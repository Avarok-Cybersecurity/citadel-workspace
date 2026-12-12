//! The installed agent's files, on the computer's disk: uploads are staged under the private
//! transfer root, and received files read from the SDK's folder, never through a link.

use super::staged::{Reservation, StagedFile};
use super::{AgentFiles, Presence};
use crate::kernel::requests::file::file_identity::{identify, FileIdentity};
use crate::kernel::requests::file::private_root::{
    browser_transfer_root_bytes, create_private_dir_exclusive, create_private_file,
    ensure_private_root,
};
use crate::kernel::requests::file::read_pulled::{read_confined, sdk_transfer_root};
use crate::kernel::requests::file::transfer_root::BrowserTransferRoot;
use crate::kernel::requests::file::upload::MAX_BROWSER_TRANSFER_TOTAL_BYTES;
use async_trait::async_trait;
use citadel_sdk::prelude::{BackendType, ObjectSource};
use citadel_user::backend::file_io::AsyncStreamWriter;
use citadel_user::file_names::sanitize_file_name;
use citadel_user::misc::AccountError;
use std::path::{Path, PathBuf};
use uuid::Uuid;

pub(crate) struct HostFiles {
    transfers: BrowserTransferRoot,
    /// Where the SDK saves received files, for a backend that keeps any.
    received: Result<PathBuf, String>,
}

impl HostFiles {
    pub(crate) fn new(transfers: BrowserTransferRoot, backend: &BackendType) -> Self {
        Self {
            transfers,
            received: sdk_transfer_root(backend),
        }
    }
}

/// `work` on the blocking pool.
async fn blocking<V: Send + 'static>(
    work: impl FnOnce() -> Result<V, String> + Send + 'static,
) -> Result<V, String> {
    crate::rt::spawn_blocking(work)
        .await
        .map_err(|e| format!("the file operation did not finish: {e}"))?
}

#[async_trait]
impl Presence for HostFiles {
    async fn holds(&self, path: &Path) -> bool {
        let path = path.to_path_buf();
        blocking(move || Ok(path.is_file())).await == Ok(true)
    }
}

#[async_trait]
impl AgentFiles for HostFiles {
    async fn stage(&self, file_name: &str, total: u64) -> Result<StagedFile, String> {
        let root = self.transfers.path().to_path_buf();
        let in_flight = self.transfers.in_flight().clone();
        let dir = root.join(Uuid::new_v4().to_string());
        let path = dir.join(sanitize_file_name(file_name, "upload"));
        blocking(move || {
            ensure_private_root(&root).map_err(|e| e.to_string())?;
            // The whole file is reserved up front, so concurrent uploads cannot all see the same
            // free space; each chunk that lands moves its bytes from the reservation to the disk.
            let (reservation, promised) = Reservation::new(in_flight, total);
            let held = browser_transfer_root_bytes(&root).saturating_add(promised);
            if held.saturating_add(total) > MAX_BROWSER_TRANSFER_TOTAL_BYTES {
                return Err(format!(
                    "the agent is already holding {held} bytes of browser files being sent; this \
                     {total} byte file would pass the {MAX_BROWSER_TRANSFER_TOTAL_BYTES} byte \
                     limit. Try again when those sends finish."
                ));
            }
            create_private_dir_exclusive(&dir).map_err(|e| e.to_string())?;
            if let Err(e) = create_private_file(&path) {
                let _empty = std::fs::remove_dir(&dir);
                return Err(e.to_string());
            }
            let writer = Box::new(Append(path.clone()));
            Ok(StagedFile::new(dir, path, writer, reservation))
        })
        .await
    }

    /// The disk says when it is full; what it has left is not asked.
    async fn room_for(&self, _bytes: u64) -> Result<(), String> {
        Ok(())
    }

    async fn source(&self, path: &Path) -> Result<Box<dyn ObjectSource>, String> {
        Ok(Box::new(path.to_path_buf()))
    }

    async fn identify(&self, path: &Path) -> Option<FileIdentity> {
        let path = path.to_path_buf();
        blocking(move || Ok(identify(&path))).await.ok().flatten()
    }

    async fn read_received(
        &self,
        saved: &Path,
        expected: &FileIdentity,
        offset: u64,
        max_len: u32,
    ) -> Result<(u64, Vec<u8>), String> {
        let root = self.received.clone()?;
        let (saved, expected) = (saved.to_path_buf(), expected.clone());
        blocking(move || read_confined(&root, &saved, &expected, offset, max_len)).await
    }

    async fn remove_file(&self, path: &Path) -> Result<(), String> {
        let removed = tokio::fs::remove_file(path).await;
        removed.map_err(|e| e.to_string())
    }

    async fn remove_staged_dir(&self, dir: &Path) -> Result<(), String> {
        match tokio::fs::remove_dir_all(dir).await {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
            _ => Ok(()),
        }
    }

    /// The SDK opened the file when the send was queued, and an open file outlives its name.
    fn sends_survive_removal(&self) -> bool {
        true
    }
}

/// Appends to a file that exists, opened again for each chunk.
struct Append(PathBuf);

#[async_trait]
impl AsyncStreamWriter for Append {
    async fn write_chunk(&mut self, data: &[u8]) -> Result<(), AccountError> {
        use tokio::io::AsyncWriteExt;
        let written = async {
            let mut file = tokio::fs::OpenOptions::new()
                .append(true)
                .open(&self.0)
                .await?;
            file.write_all(data).await?;
            file.flush().await
        };
        written
            .await
            .map_err(|e: std::io::Error| AccountError::io(e.to_string()))
    }

    async fn finish(self: Box<Self>) -> Result<(), AccountError> {
        Ok(())
    }
}
