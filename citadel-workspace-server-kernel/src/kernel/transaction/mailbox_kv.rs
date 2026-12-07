//! The mailbox's rows (`kernel::mailbox::kv`) in the server's account backend, in a byte-map
//! namespace of their own, so loading them reads only them.

use super::BackendTransactionManager;
use crate::kernel::mailbox::kv::MailboxKv;
use citadel_sdk::prelude::Ratchet;

const NAMESPACE: &str = "_MULTIPATH_MAILBOX";
/// The server's own byte map: the session and peer CIDs every other server record uses
/// (`propose_target(0, 0)` in mod.rs).
const SERVER: (u64, u64) = (0, 0);

fn test_key(key: &str) -> String {
    format!("{NAMESPACE}/{key}")
}

#[async_trait::async_trait]
impl<R: Ratchet + Send + Sync + 'static> MailboxKv for BackendTransactionManager<R> {
    async fn all(&self) -> Result<Vec<(String, Vec<u8>)>, String> {
        let Some(remote) = self.node_remote.read().clone() else {
            let prefix = test_key("");
            return Ok(self
                .test_storage
                .read()
                .iter()
                .filter_map(|(k, v)| Some((k.strip_prefix(&prefix)?.to_string(), v.clone())))
                .collect());
        };
        let map = remote
            .account_manager()
            .get_persistence_handler()
            .get_byte_map_values_by_key(SERVER.0, SERVER.1, NAMESPACE)
            .await
            .map_err(|e| e.into_string())?;
        Ok(map.into_iter().collect())
    }

    async fn put(&self, key: String, value: Vec<u8>) -> Result<(), String> {
        let Some(remote) = self.node_remote.read().clone() else {
            self.test_storage.write().insert(test_key(&key), value);
            return Ok(());
        };
        remote
            .account_manager()
            .get_persistence_handler()
            .store_byte_map_value(SERVER.0, SERVER.1, NAMESPACE, &key, value)
            .await
            .map(|_| ())
            .map_err(|e| e.into_string())
    }

    async fn remove(&self, key: String) -> Result<(), String> {
        let Some(remote) = self.node_remote.read().clone() else {
            self.test_storage.write().remove(&test_key(&key));
            return Ok(());
        };
        remote
            .account_manager()
            .get_persistence_handler()
            .remove_byte_map_value(SERVER.0, SERVER.1, NAMESPACE, &key)
            .await
            .map(|_| ())
            .map_err(|e| e.into_string())
    }
}
