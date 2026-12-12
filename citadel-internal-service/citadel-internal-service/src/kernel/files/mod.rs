//! The files an agent keeps for its accounts: what a page staged to send, and what the SDK
//! received. The installed agent keeps them on the computer's disk (host.rs); the in-page agent
//! keeps them in the browser's storage, beside its accounts (store.rs). Request handlers use
//! [`AgentFiles`] and know neither.

#[cfg(not(target_arch = "wasm32"))]
pub(crate) mod host;
pub(crate) mod staged;
pub mod store;

use crate::kernel::requests::file::file_identity::FileIdentity;
use crate::kernel::CitadelWorkspaceService;
use async_trait::async_trait;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::prelude::{ObjectSource, Ratchet};
use staged::StagedFile;
use std::path::Path;
use std::sync::Arc;

/// Whether a file is still where it was put.
#[async_trait]
pub(crate) trait Presence: Send + Sync {
    async fn holds(&self, path: &Path) -> bool;
}

/// A test says which files are there with a closure.
#[cfg(test)]
#[async_trait]
impl<F: Fn(&Path) -> bool + Send + Sync> Presence for F {
    async fn holds(&self, path: &Path) -> bool {
        self(path)
    }
}

#[async_trait]
pub(crate) trait AgentFiles: Presence {
    /// A private directory with an empty file in it to fill with `total` bytes, refused when
    /// there is no room for them. `file_name` may be anything a page sent.
    async fn stage(&self, file_name: &str, total: u64) -> Result<StagedFile, String>;

    /// Refuses a file of `bytes` there is no room for, in words for the person.
    async fn room_for(&self, bytes: u64) -> Result<(), String>;

    /// The file at `path`, to send.
    async fn source(&self, path: &Path) -> Result<Box<dyn ObjectSource>, String>;

    /// What the file at `path` is now; `None` unless it is a regular file.
    async fn identify(&self, path: &Path) -> Option<FileIdentity>;

    /// Up to `max_len` bytes at `offset` of the received file at `saved`, and its size, if it is
    /// in the folder of received files and still the one `expected` identifies.
    async fn read_received(
        &self,
        saved: &Path,
        expected: &FileIdentity,
        offset: u64,
        max_len: u32,
    ) -> Result<(u64, Vec<u8>), String>;

    /// Removes the file at `path`.
    async fn remove_file(&self, path: &Path) -> Result<(), String>;

    /// Removes the directory of a staged file; already gone is fine.
    async fn remove_staged_dir(&self, dir: &Path) -> Result<(), String>;

    /// Whether a staged file may be removed while a transfer is still reading it.
    fn sends_survive_removal(&self) -> bool;
}

impl<T: IOInterface, R: Ratchet> CitadelWorkspaceService<T, R> {
    /// This agent's files.
    #[cfg(not(target_arch = "wasm32"))]
    pub(crate) fn files(&self) -> Result<Arc<dyn AgentFiles>, String> {
        let backend = self.remote().account_manager().get_backend_type();
        let transfers = self.browser_transfers.clone();
        Ok(Arc::new(host::HostFiles::new(transfers, backend)))
    }

    /// This agent's files, refused when the page was given a store that keeps none.
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn files(&self) -> Result<Arc<dyn AgentFiles>, String> {
        let backend = self.remote().account_manager().get_backend_type();
        let store = backend.file_store().ok_or(store::KEEPS_NOTHING)?;
        Ok(Arc::new(store::StoreFiles::new(
            store,
            self.browser_transfers.clone(),
        )))
    }
}
