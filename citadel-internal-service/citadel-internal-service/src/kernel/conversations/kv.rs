//! Where the conversation store's records live: the agent's LocalDB, bucket 0,
//! under the keys the web UI has always used. Behind a trait so the store's
//! algorithms are tested over a map.

use crate::kernel::ilm::HostIo;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, KEY_NOT_FOUND,
};
use futures::future::BoxFuture;
use std::sync::Arc;
use uuid::Uuid;

pub(crate) type KvResult<T> = Result<T, String>;

/// A key with the value it is to have; `None`, no longer any.
pub(crate) type Written = (String, Option<Vec<u8>>);

pub(crate) trait ConversationKv: Send + Sync {
    fn get<'a>(&'a self, key: &'a str) -> BoxFuture<'a, KvResult<Option<Vec<u8>>>>;
    fn set<'a>(&'a self, key: &'a str, value: Vec<u8>) -> BoxFuture<'a, KvResult<()>>;
    fn delete<'a>(&'a self, key: &'a str) -> BoxFuture<'a, KvResult<()>>;
    fn keys(&self) -> BoxFuture<'_, KvResult<Vec<String>>>;
    /// Writes all of `changes`: one after the other, in order, where the store cannot write them
    /// together. An agent's own bucket does (`StoredKv`): a crash leaves none or every one.
    fn change(&self, changes: Vec<Written>) -> BoxFuture<'_, KvResult<()>> {
        Box::pin(async move {
            for (key, value) in changes {
                match value {
                    Some(value) => self.set(&key, value).await?,
                    None => self.delete(&key).await?,
                }
            }
            Ok(())
        })
    }
}

/// A LocalDB bucket through the agent's own handlers (`HostIo::local_db`): bucket 0, the
/// agent's own, for the conversation store (`HostKv::global`), or one account's.
pub(crate) struct HostKv {
    io: Arc<dyn HostIo>,
    cid: u64,
}

impl HostKv {
    pub(crate) fn global(io: Arc<dyn HostIo>) -> Self {
        Self { io, cid: 0 }
    }

    /// The signed-in account `cid`'s own store, which only its own windows may read raw.
    pub(crate) fn account(io: Arc<dyn HostIo>, cid: u64) -> Self {
        Self { io, cid }
    }
}

impl ConversationKv for HostKv {
    fn get<'a>(&'a self, key: &'a str) -> BoxFuture<'a, KvResult<Option<Vec<u8>>>> {
        Box::pin(async move {
            let request = InternalServiceRequest::LocalDBGetKV {
                request_id: Uuid::new_v4(),
                cid: self.cid,
                peer_cid: None,
                key: key.to_string(),
            };
            match self.io.local_db(request).await {
                InternalServiceResponse::LocalDBGetKVSuccess(ok) => Ok(Some(ok.value)),
                InternalServiceResponse::LocalDBGetKVFailure(f) if f.message == KEY_NOT_FOUND => {
                    Ok(None)
                }
                InternalServiceResponse::LocalDBGetKVFailure(f) => Err(f.message),
                other => Err(format!("unexpected answer reading {key}: {other:?}")),
            }
        })
    }

    fn set<'a>(&'a self, key: &'a str, value: Vec<u8>) -> BoxFuture<'a, KvResult<()>> {
        Box::pin(async move {
            let request = InternalServiceRequest::LocalDBSetKV {
                request_id: Uuid::new_v4(),
                cid: self.cid,
                peer_cid: None,
                key: key.to_string(),
                value,
            };
            match self.io.local_db(request).await {
                InternalServiceResponse::LocalDBSetKVSuccess(_) => Ok(()),
                other => Err(format!("writing {key} failed: {other:?}")),
            }
        })
    }

    fn delete<'a>(&'a self, key: &'a str) -> BoxFuture<'a, KvResult<()>> {
        Box::pin(async move {
            let request = InternalServiceRequest::LocalDBDeleteKV {
                request_id: Uuid::new_v4(),
                cid: self.cid,
                peer_cid: None,
                key: key.to_string(),
            };
            match self.io.local_db(request).await {
                InternalServiceResponse::LocalDBDeleteKVSuccess(_) => Ok(()),
                InternalServiceResponse::LocalDBDeleteKVFailure(f)
                    if f.message.contains(KEY_NOT_FOUND) =>
                {
                    Ok(())
                }
                other => Err(format!("deleting {key} failed: {other:?}")),
            }
        })
    }

    fn keys(&self) -> BoxFuture<'_, KvResult<Vec<String>>> {
        Box::pin(async move {
            let request = InternalServiceRequest::LocalDBGetAllKV {
                request_id: Uuid::new_v4(),
                cid: self.cid,
                peer_cid: None,
            };
            match self.io.local_db(request).await {
                InternalServiceResponse::LocalDBGetAllKVSuccess(ok) => {
                    Ok(ok.map.into_keys().collect())
                }
                other => Err(format!("listing keys failed: {other:?}")),
            }
        })
    }
}

/// A store shared by two readers, for tests.
#[cfg(test)]
impl ConversationKv for Arc<MemoryKv> {
    fn get<'a>(&'a self, key: &'a str) -> BoxFuture<'a, KvResult<Option<Vec<u8>>>> {
        self.as_ref().get(key)
    }
    fn set<'a>(&'a self, key: &'a str, value: Vec<u8>) -> BoxFuture<'a, KvResult<()>> {
        self.as_ref().set(key, value)
    }
    fn delete<'a>(&'a self, key: &'a str) -> BoxFuture<'a, KvResult<()>> {
        self.as_ref().delete(key)
    }
    fn keys(&self) -> BoxFuture<'_, KvResult<Vec<String>>> {
        self.as_ref().keys()
    }
    fn change(&self, changes: Vec<Written>) -> BoxFuture<'_, KvResult<()>> {
        self.as_ref().change(changes)
    }
}

/// A store in memory, for tests.
#[cfg(test)]
#[derive(Default)]
pub(crate) struct MemoryKv(
    pub(crate) parking_lot::Mutex<std::collections::BTreeMap<String, Vec<u8>>>,
);

#[cfg(test)]
impl ConversationKv for MemoryKv {
    fn get<'a>(&'a self, key: &'a str) -> BoxFuture<'a, KvResult<Option<Vec<u8>>>> {
        let value = self.0.lock().get(key).cloned();
        Box::pin(async move { Ok(value) })
    }
    fn set<'a>(&'a self, key: &'a str, value: Vec<u8>) -> BoxFuture<'a, KvResult<()>> {
        self.0.lock().insert(key.to_string(), value);
        Box::pin(async { Ok(()) })
    }
    fn delete<'a>(&'a self, key: &'a str) -> BoxFuture<'a, KvResult<()>> {
        self.0.lock().remove(key);
        Box::pin(async { Ok(()) })
    }
    fn keys(&self) -> BoxFuture<'_, KvResult<Vec<String>>> {
        let keys = self.0.lock().keys().cloned().collect();
        Box::pin(async move { Ok(keys) })
    }
    fn change(&self, changes: Vec<Written>) -> BoxFuture<'_, KvResult<()>> {
        let mut values = self.0.lock();
        for (key, value) in changes {
            let _before = match value {
                Some(value) => values.insert(key, value),
                None => values.remove(&key),
            };
        }
        Box::pin(async { Ok(()) })
    }
}
