//! The workspace home's page: one record in the server's backend, absent until somebody saves it.
//!
//! The home is the workspace root, which is a `Workspace` record and never a stored node. Its page
//! is kept apart from that record, which every member is sent again on any change to the workspace.
//! Written under `lock_nodes`, as every page is.

use super::BackendTransactionManager;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::structs::mdx_content_hash;
use serde::{Deserialize, Serialize};

const KEY: &str = "citadel_workspace.home_page";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HomePage {
    pub mdx_content: String,
    pub mdx_content_hash: String,
    pub updated_at: u64,
}

impl HomePage {
    /// What the home reads as before anybody saves it: no content.
    pub fn unwritten() -> Self {
        Self {
            mdx_content: String::new(),
            mdx_content_hash: mdx_content_hash(""),
            updated_at: 0,
        }
    }
}

impl<R: Ratchet + Send + Sync + 'static> BackendTransactionManager<R> {
    pub async fn get_home_page(&self) -> Result<HomePage, NetworkError> {
        Ok(self
            .get_record(KEY)
            .await?
            .unwrap_or_else(HomePage::unwritten))
    }

    pub async fn save_home_page(&self, page: &HomePage) -> Result<(), NetworkError> {
        self.save_record(KEY, page).await
    }
}
