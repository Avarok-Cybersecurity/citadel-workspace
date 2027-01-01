//! The I/O of a workspace's rules about apps. Nothing is decided here; every write is made under
//! `APPS_LOCK`.
//!
//! - `citadel_workspace.apps.policy`: the rules now (`AppPolicy`). Absent until they are set up.
//! - `citadel_workspace.apps.policy_change.<revision>`: what that revision changed, the newest
//!   `KEPT_CHANGES`.
//! - `citadel_workspace.apps.policy_at.<revision>`: the rules as they were, to put back, the
//!   newest `KEPT_POLICIES`.
//!
//! The rules are written last: a save cut short leaves history of a revision that never was,
//! which reads past the current revision ignore and the next save replaces.

use super::BackendTransactionManager;
use crate::kernel::apps::records::PREFIX;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::app_policy::AppPolicy;
use citadel_workspace_types::app_policy_answers::PolicyRecord;

pub(crate) const POLICY_KEY: &str = "citadel_workspace.apps.policy";
pub(crate) const KEPT_CHANGES: u32 = 2000;
pub(crate) const KEPT_POLICIES: u32 = 50;

fn change_key(revision: u32) -> String {
    format!("{PREFIX}policy_change.{revision}")
}

fn earlier_key(revision: u32) -> String {
    format!("{PREFIX}policy_at.{revision}")
}

impl<R: Ratchet + Send + Sync + 'static> BackendTransactionManager<R> {
    pub(crate) async fn app_policy(&self) -> Result<Option<AppPolicy>, NetworkError> {
        self.backend_get(POLICY_KEY).await
    }

    pub(crate) async fn app_policy_change(
        &self,
        revision: u32,
    ) -> Result<Option<PolicyRecord>, NetworkError> {
        self.backend_get(&change_key(revision)).await
    }

    pub(crate) async fn app_policy_at(
        &self,
        revision: u32,
    ) -> Result<Option<AppPolicy>, NetworkError> {
        self.backend_get(&earlier_key(revision)).await
    }

    /// The rules kept to be put back, as they were up to `revision`.
    pub(crate) async fn app_policies_kept(
        &self,
        revision: u32,
    ) -> Result<Vec<AppPolicy>, NetworkError> {
        let mut kept = Vec::new();
        for at in revision.saturating_sub(KEPT_POLICIES)..=revision {
            kept.extend(self.app_policy_at(at).await?);
        }
        Ok(kept)
    }

    pub(crate) async fn save_kept_app_policy(&self, kept: &AppPolicy) -> Result<(), NetworkError> {
        self.backend_save(&earlier_key(kept.revision), kept).await
    }

    /// Save `policy` and what made it, dropping the history past what is kept.
    pub(crate) async fn save_app_policy(
        &self,
        policy: &AppPolicy,
        change: &PolicyRecord,
    ) -> Result<(), NetworkError> {
        let revision = policy.revision;
        self.backend_save(&change_key(revision), change).await?;
        self.backend_save(&earlier_key(revision), policy).await?;
        if let Some(old) = revision.checked_sub(KEPT_CHANGES).filter(|r| *r > 0) {
            self.backend_delete(&change_key(old)).await?;
        }
        if let Some(old) = revision.checked_sub(KEPT_POLICIES).filter(|r| *r > 0) {
            self.backend_delete(&earlier_key(old)).await?;
        }
        self.backend_save(POLICY_KEY, policy).await
    }
}
