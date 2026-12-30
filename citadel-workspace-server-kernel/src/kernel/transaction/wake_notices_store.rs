//! The wake-notice store's I/O: each member's `WakePrefs`, and each sender's counters
//! (`kernel::wake_notices::rules::SenderRecord`). Nothing is decided here.

use super::BackendTransactionManager;
use crate::kernel::wake_notices::rules::SenderRecord;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::wake_notices::WakePrefs;

const PREFIX: &str = "citadel_workspace.wake.";

/// Serialises each sender's read-check-write of their counters, so two notices at once cannot
/// both spend the last one.
pub(crate) static WAKE_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

fn prefs_key(user: &str) -> String {
    format!("{PREFIX}prefs.{user}")
}

fn sender_key(sender: &str) -> String {
    format!("{PREFIX}sender.{sender}")
}

impl<R: Ratchet + Send + Sync + 'static> BackendTransactionManager<R> {
    /// `user`'s stored rule, or none if they never set one.
    pub(crate) async fn wake_prefs(&self, user: &str) -> Result<Option<WakePrefs>, NetworkError> {
        self.backend_get(&prefs_key(user)).await
    }

    pub(crate) async fn save_wake_prefs(
        &self,
        user: &str,
        prefs: &WakePrefs,
    ) -> Result<(), NetworkError> {
        self.backend_save(&prefs_key(user), prefs).await
    }

    pub(crate) async fn delete_wake_prefs(&self, user: &str) -> Result<(), NetworkError> {
        self.backend_delete(&prefs_key(user)).await
    }

    pub(crate) async fn wake_sender_record(
        &self,
        sender: &str,
    ) -> Result<Option<SenderRecord>, NetworkError> {
        self.backend_get(&sender_key(sender)).await
    }

    /// Called under `WAKE_LOCK`.
    pub(crate) async fn save_wake_sender_record(
        &self,
        sender: &str,
        record: &SenderRecord,
    ) -> Result<(), NetworkError> {
        self.backend_save(&sender_key(sender), record).await
    }
}
