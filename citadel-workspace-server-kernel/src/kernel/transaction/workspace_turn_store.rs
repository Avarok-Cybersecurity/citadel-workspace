//! The workspace's own TURN servers' I/O (`kernel::workspace_turn::records`). Nothing is decided
//! here. Every read-modify-write is made under `WORKSPACE_TURN_LOCK`, which the caller takes.

use super::BackendTransactionManager;
use crate::kernel::workspace_turn::records::{StoredTurnServers, SERVERS_KEY};
use citadel_sdk::prelude::{NetworkError, Ratchet};

/// Serialises every read-modify-write of the list.
pub(crate) static WORKSPACE_TURN_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

impl<R: Ratchet + Send + Sync + 'static> BackendTransactionManager<R> {
    pub(crate) async fn workspace_turn_servers(&self) -> Result<StoredTurnServers, NetworkError> {
        Ok(self.backend_get(SERVERS_KEY).await?.unwrap_or_default())
    }

    pub(crate) async fn save_workspace_turn_servers(
        &self,
        servers: &StoredTurnServers,
    ) -> Result<(), NetworkError> {
        self.backend_save(SERVERS_KEY, servers).await
    }
}
