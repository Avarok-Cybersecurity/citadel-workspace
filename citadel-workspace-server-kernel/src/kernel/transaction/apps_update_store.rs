//! The I/O of updating installs (`apps::auto_update`). Nothing is decided here; every
//! read-modify-write is made under `APPS_LOCK`, which the caller takes.
//!
//! - `citadel_workspace.apps.updates.<install id>`: what people said about its updates.
//! - `citadel_workspace.apps.updates_due`: which apps have a release their installs were not all
//!   looked at for, and how far that got, so a server that stops in the middle carries on.

use super::BackendTransactionManager;
use crate::kernel::apps::auto_update::UpdateSettings;
use crate::kernel::apps::records::PREFIX;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct UpdatesDue {
    pub apps: BTreeSet<String>,
    /// The scope key and id of the last install looked at.
    pub after: Option<(String, String)>,
    /// How often a release was marked, so one that comes while the installs are looked at for the
    /// last is never taken for looked at.
    pub marks: u64,
}

fn due_key() -> String {
    format!("{PREFIX}updates_due")
}

pub(crate) fn updates_key(install_id: &str) -> String {
    format!("{PREFIX}updates.{install_id}")
}

impl<R: Ratchet + Send + Sync + 'static> BackendTransactionManager<R> {
    pub(crate) async fn update_settings(
        &self,
        install_id: &str,
    ) -> Result<UpdateSettings, NetworkError> {
        let said = self.backend_get(&updates_key(install_id)).await?;
        Ok(said.unwrap_or_else(UpdateSettings::untouched))
    }

    pub(crate) async fn save_update_settings(
        &self,
        install_id: &str,
        settings: &UpdateSettings,
    ) -> Result<(), NetworkError> {
        self.backend_save(&updates_key(install_id), settings).await
    }

    /// None on a server that never looked: every app is due.
    pub(crate) async fn updates_due(&self) -> Result<Option<UpdatesDue>, NetworkError> {
        self.backend_get(&due_key()).await
    }

    pub(crate) async fn save_updates_due(&self, due: &UpdatesDue) -> Result<(), NetworkError> {
        self.backend_save(&due_key(), due).await
    }

    /// `app_id` has another release: look at every install of it, from the first.
    pub(crate) async fn mark_updates_due(&self, app_id: &str) -> Result<(), NetworkError> {
        let Some(mut due) = self.updates_due().await? else {
            return Ok(());
        };
        due.apps.insert(app_id.to_string());
        due.after = None;
        due.marks += 1;
        self.save_updates_due(&due).await
    }

    /// The scope key and id of the `count` installs after `after`, in order.
    pub(crate) async fn app_installs_after(
        &self,
        after: Option<&(String, String)>,
        count: usize,
    ) -> Result<Vec<(String, String)>, NetworkError> {
        let mut found = Vec::new();
        for scope in self.app_scopes().await? {
            if found.len() == count {
                break;
            }
            if after.is_some_and(|(done, _)| scope < *done) {
                continue;
            }
            let ids = self.app_install_ids_at(&scope).await?;
            let places = ids.into_iter().map(|id| (scope.clone(), id));
            let left = count - found.len();
            found.extend(places.filter(|at| Some(at) > after).take(left));
        }
        Ok(found)
    }
}
