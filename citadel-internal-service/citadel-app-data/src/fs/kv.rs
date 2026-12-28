//! The port beneath a Citadel folder: one key-value store, whose writes are atomic per key. The
//! guest SDK implements it with the host's `storage` calls.

use crate::{MaybeSend, MaybeSync};
use std::collections::BTreeMap;
use std::future::{ready, Future};
use std::io::Result;
use std::sync::{Arc, Mutex, MutexGuard};

/// One page of keys in order; pass `next` back as `cursor`.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct KvPage {
    pub keys: Vec<String>,
    pub next: Option<String>,
}

/// A handle; cloning it names the same store.
pub trait Kv: Clone + MaybeSend + MaybeSync + 'static {
    fn get(&self, key: &str) -> impl Future<Output = Result<Option<Vec<u8>>>> + MaybeSend;
    fn set(&self, key: &str, value: Vec<u8>) -> impl Future<Output = Result<()>> + MaybeSend;
    /// `Ok` when the key was not there.
    fn delete(&self, key: &str) -> impl Future<Output = Result<()>> + MaybeSend;
    fn list(
        &self,
        prefix: &str,
        cursor: Option<String>,
    ) -> impl Future<Output = Result<KvPage>> + MaybeSend;
}

/// A store in memory, gone with its last handle: scratch space, and what tests run over.
#[derive(Clone, Debug, Default)]
pub struct MemKv(Arc<Mutex<BTreeMap<String, Vec<u8>>>>);

impl MemKv {
    fn map(&self) -> MutexGuard<'_, BTreeMap<String, Vec<u8>>> {
        self.0.lock().unwrap_or_else(|held| held.into_inner())
    }

    /// Every key, for a look at what a folder keeps.
    pub fn keys(&self) -> Vec<String> {
        self.map().keys().cloned().collect()
    }
}

impl Kv for MemKv {
    fn get(&self, key: &str) -> impl Future<Output = Result<Option<Vec<u8>>>> + MaybeSend {
        ready(Ok(self.map().get(key).cloned()))
    }

    fn set(&self, key: &str, value: Vec<u8>) -> impl Future<Output = Result<()>> + MaybeSend {
        self.map().insert(key.into(), value);
        ready(Ok(()))
    }

    fn delete(&self, key: &str) -> impl Future<Output = Result<()>> + MaybeSend {
        self.map().remove(key);
        ready(Ok(()))
    }

    fn list(
        &self,
        prefix: &str,
        _cursor: Option<String>,
    ) -> impl Future<Output = Result<KvPage>> + MaybeSend {
        let map = self.map();
        let keys = map.keys().filter(|k| k.starts_with(prefix)).cloned();
        ready(Ok(KvPage {
            keys: keys.collect(),
            next: None,
        }))
    }
}

/// Every key under `prefix`.
pub(crate) async fn all_keys(kv: &impl Kv, prefix: &str) -> Result<Vec<String>> {
    let mut keys = Vec::new();
    let mut cursor = None;
    loop {
        let page = kv.list(prefix, cursor).await?;
        keys.extend(page.keys);
        cursor = page.next;
        if cursor.is_none() {
            return Ok(keys);
        }
    }
}
