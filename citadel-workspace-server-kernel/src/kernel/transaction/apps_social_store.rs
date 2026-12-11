//! The I/O of what members say about apps (`kernel::apps::{asks, reviews}`): the workspace's
//! asks, each app's reviews and which apps have any. Nothing is decided here.
//!
//! - `citadel_workspace.apps.asks`: every kept `InstallAsk`, at most `MAX_STORED_ASKS`.
//! - `citadel_workspace.apps.reviews.<app id>`: that app's `AppReview`s, one per member.
//! - `citadel_workspace.apps.reviewed`: the app ids with reviews, so ratings need no key scan.
//!
//! Every read-modify-write is made under `SOCIAL_LOCK`, which the caller takes.

use super::BackendTransactionManager;
use crate::kernel::apps::records::PREFIX;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::apps_social::{AppReview, InstallAsk};
use std::collections::BTreeSet;

/// Serialises every ask and review read-modify-write.
pub(crate) static SOCIAL_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

fn asks_key() -> String {
    format!("{PREFIX}asks")
}

fn reviews_key(app_id: &str) -> String {
    format!("{PREFIX}reviews.{app_id}")
}

fn reviewed_key() -> String {
    format!("{PREFIX}reviewed")
}

impl<R: Ratchet + Send + Sync + 'static> BackendTransactionManager<R> {
    pub(crate) async fn app_asks(&self) -> Result<Vec<InstallAsk>, NetworkError> {
        Ok(self.backend_get(&asks_key()).await?.unwrap_or_default())
    }

    pub(crate) async fn save_app_asks(&self, asks: &[InstallAsk]) -> Result<(), NetworkError> {
        self.backend_save(&asks_key(), &asks).await
    }

    /// `app_id`'s reviews; the caller has checked `app_id` names a review record.
    pub(crate) async fn app_reviews(&self, app_id: &str) -> Result<Vec<AppReview>, NetworkError> {
        Ok(self
            .backend_get(&reviews_key(app_id))
            .await?
            .unwrap_or_default())
    }

    pub(crate) async fn reviewed_apps(&self) -> Result<BTreeSet<String>, NetworkError> {
        Ok(self.backend_get(&reviewed_key()).await?.unwrap_or_default())
    }

    /// Store `app_id`'s reviews, and keep the index of reviewed apps in step.
    pub(crate) async fn save_app_reviews(
        &self,
        app_id: &str,
        reviews: &[AppReview],
    ) -> Result<(), NetworkError> {
        let mut reviewed = self.reviewed_apps().await?;
        if reviews.is_empty() {
            self.backend_delete(&reviews_key(app_id)).await?;
            if reviewed.remove(app_id) {
                self.backend_save(&reviewed_key(), &reviewed).await?;
            }
            return Ok(());
        }
        self.backend_save(&reviews_key(app_id), &reviews).await?;
        if reviewed.insert(app_id.to_string()) {
            self.backend_save(&reviewed_key(), &reviewed).await?;
        }
        Ok(())
    }
}
