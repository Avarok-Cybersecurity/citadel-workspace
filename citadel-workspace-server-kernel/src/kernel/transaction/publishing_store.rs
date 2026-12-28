//! Published pages' I/O (`kernel::publishing`): a node's draft, its list of releases, and each
//! release's files, all in records of their own. Nothing is decided here. Every read-modify-write
//! is made under `PUBLISHING_LOCK`, which the caller takes.

use super::BackendTransactionManager;
use crate::kernel::deployment::static_page::PageRelease;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::publishing::{
    PublishDraft, PublishEvent, ReleaseSummary, MAX_PUBLISH_EVENTS,
};
use serde::{Deserialize, Serialize};

/// Serialises every read-modify-write of a published page.
pub(crate) static PUBLISHING_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// What a node has published: absent until its first release.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PublishedIndex {
    /// The release people see, one of `releases`.
    pub live: Option<String>,
    /// Newest first.
    pub releases: Vec<ReleaseSummary>,
    /// Newest first. In this record, so a change is kept with who made it or not at all.
    pub history: Vec<PublishEvent>,
}

impl PublishedIndex {
    pub(crate) fn note(&mut self, event: PublishEvent) {
        self.history.insert(0, event);
        self.history.truncate(MAX_PUBLISH_EVENTS);
    }
}

fn draft_key(node_id: &str) -> String {
    format!("publishing/draft/v1/{node_id}")
}

fn index_key(node_id: &str) -> String {
    format!("publishing/index/v1/{node_id}")
}

fn release_key(node_id: &str, release_id: &str) -> String {
    format!("publishing/release/v1/{node_id}/{release_id}")
}

impl<R: Ratchet + Send + Sync + 'static> BackendTransactionManager<R> {
    pub(crate) async fn publish_draft(
        &self,
        node_id: &str,
    ) -> Result<Option<PublishDraft>, NetworkError> {
        self.get_record(&draft_key(node_id)).await
    }

    pub(crate) async fn save_publish_draft(
        &self,
        node_id: &str,
        draft: &PublishDraft,
    ) -> Result<(), NetworkError> {
        self.save_record(&draft_key(node_id), draft).await
    }

    pub(crate) async fn published_index(
        &self,
        node_id: &str,
    ) -> Result<PublishedIndex, NetworkError> {
        Ok(self
            .get_record(&index_key(node_id))
            .await?
            .unwrap_or_default())
    }

    pub(crate) async fn save_published_index(
        &self,
        node_id: &str,
        index: &PublishedIndex,
    ) -> Result<(), NetworkError> {
        self.save_record(&index_key(node_id), index).await
    }

    pub(crate) async fn page_release(
        &self,
        node_id: &str,
        release_id: &str,
    ) -> Result<Option<PageRelease>, NetworkError> {
        self.get_record(&release_key(node_id, release_id)).await
    }

    pub(crate) async fn save_page_release(
        &self,
        node_id: &str,
        release: &PageRelease,
    ) -> Result<(), NetworkError> {
        self.save_record(&release_key(node_id, &release.id), release)
            .await
    }

    pub(crate) async fn delete_page_release(
        &self,
        node_id: &str,
        release_id: &str,
    ) -> Result<(), NetworkError> {
        self.delete_record(&release_key(node_id, release_id)).await
    }
}
