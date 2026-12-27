//! The host's `storage` calls as the store beneath a folder.

use crate::storage;
use crate::task::next_turn;
use crate::{Pending, Refused};
use citadel_app_data::fs::{Kv, KvPage};
use std::io::{Error, ErrorKind, Result};

/// One of the host's key-value stores; the default is the one on the person's machine.
#[derive(Clone, Debug)]
pub struct HostKv(storage::Kv);

impl HostKv {
    pub fn local() -> HostKv {
        HostKv(storage::local())
    }

    pub fn user() -> HostKv {
        HostKv(storage::user())
    }
}

impl Default for HostKv {
    fn default() -> HostKv {
        HostKv::local()
    }
}

pub(super) fn io_error(refused: Refused) -> Error {
    let (kind, why) = match refused {
        Refused::Ungranted => (ErrorKind::PermissionDenied, "not granted".to_string()),
        Refused::Policy(why) => (ErrorKind::PermissionDenied, why),
        Refused::Unavailable(why) => (ErrorKind::NotConnected, why),
        Refused::Limit(what) if what == "timeout" => (ErrorKind::TimedOut, what),
        Refused::Limit(what) if what.contains("quota") => (ErrorKind::StorageFull, what),
        Refused::Limit(what) => (ErrorKind::QuotaExceeded, what),
        Refused::Remote(status) => (ErrorKind::Other, format!("status {status}")),
    };
    Error::new(kind, why)
}

/// `call`, again at each turn while the host's rate is spent.
async fn paced<T: 'static>(call: impl Fn() -> Pending<T>) -> Result<T> {
    loop {
        match call().await {
            Err(Refused::Limit(what)) if what == "host_calls" || what == "server_calls" => {
                next_turn().await
            }
            answer => return answer.map_err(io_error),
        }
    }
}

impl Kv for HostKv {
    async fn get(&self, key: &str) -> Result<Option<Vec<u8>>> {
        paced(|| self.0.get(key)).await
    }

    async fn set(&self, key: &str, value: Vec<u8>) -> Result<()> {
        paced(|| self.0.set(key, &value)).await
    }

    async fn delete(&self, key: &str) -> Result<()> {
        paced(|| self.0.delete(key)).await
    }

    async fn list(&self, prefix: &str, cursor: Option<String>) -> Result<KvPage> {
        let page = paced(|| self.0.list(prefix, cursor.clone())).await?;
        Ok(KvPage {
            keys: page.keys,
            next: page.next,
        })
    }
}
