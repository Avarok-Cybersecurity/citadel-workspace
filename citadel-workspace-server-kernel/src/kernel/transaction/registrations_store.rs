//! Which registration of a username this server's records about it were made under.
//!
//! A CID is derived from the username, so it does not tell one registration of a name from the
//! next. The moment the account was registered does: the SDK keeps it on the account record from
//! the start and never changes it.

use super::BackendTransactionManager;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_types::user::username_to_cid;
use serde::{Deserialize, Serialize};

/// Whose `username`'s records are.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct RecordedRegistration {
    pub username: String,
    pub state: RegistrationState,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) enum RegistrationState {
    /// Of the account registered then (RFC 3339, as the account record holds it).
    Since(String),
    /// Of an account that was not recorded and not found when the server first looked, at this
    /// time of its clock.
    MissingAt { at_ms: u64 },
    /// Of an account that was deregistered: they are to go. `since` is when it was registered,
    /// if that was recorded.
    Deregistered { since: Option<String> },
}

fn key(cid: u64) -> String {
    format!("citadel_workspace.registration.{cid}")
}

impl<R: Ratchet + Send + Sync + 'static> BackendTransactionManager<R> {
    pub(crate) async fn recorded_registration(
        &self,
        cid: u64,
    ) -> Result<Option<RecordedRegistration>, NetworkError> {
        self.backend_get(&key(cid)).await
    }

    pub(crate) async fn save_recorded_registration(
        &self,
        registration: &RecordedRegistration,
    ) -> Result<(), NetworkError> {
        let cid = username_to_cid(&registration.username);
        self.backend_save(&key(cid), registration).await
    }

    /// When the account `username` was registered, `None` when there is no such account. An
    /// account that is stored but could not be read is an error: it is not gone.
    pub(crate) async fn account_since(
        &self,
        username: &str,
    ) -> Result<Option<String>, NetworkError> {
        let cid = username_to_cid(username);
        let failed = |e: &dyn std::fmt::Display| {
            NetworkError::msg(format!("Could not read the account '{username}': {e}"))
        };
        let remote = self.get_node_remote()?;
        let accounts = remote.account_manager().get_persistence_handler();
        if let Some(account) = accounts
            .get_client_metadata(cid)
            .await
            .map_err(|e| failed(&e))?
        {
            return Ok(Some(account.creation_date));
        }
        let unread = accounts
            .accounts_not_loaded()
            .await
            .map_err(|e| failed(&e))?;
        if unread.contains(&cid) {
            return Err(failed(&"it is stored, but did not load"));
        }
        Ok(None)
    }
}
