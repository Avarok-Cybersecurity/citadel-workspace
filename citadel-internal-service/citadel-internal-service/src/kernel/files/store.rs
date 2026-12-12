//! The in-page agent's files, in the browser's storage beside its accounts. Only this agent
//! writes there (one runs per store), and a name is never a link, so what confines a path is
//! that it lies under the folder of received files.

use super::staged::{Reservation, StagedFile};
use super::{AgentFiles, Presence};
use crate::kernel::pulled_reads::plan_chunk;
use crate::kernel::requests::file::file_identity::FileIdentity;
use crate::kernel::requests::file::read_pulled::SDK_FILE_TRANSFER_SUBDIR;
use crate::kernel::requests::file::transfer_root::BrowserTransferRoot;
use async_trait::async_trait;
use citadel_sdk::prelude::ObjectSource;
use citadel_user::backend::file_store::FileStore;
use citadel_user::backend::stored_object::StoredObject;
use citadel_user::file_names::sanitize_file_name;
use std::path::{Component, Path, PathBuf};
use uuid::Uuid;

/// Why an agent whose store keeps no files refuses them.
#[cfg(target_arch = "wasm32")]
pub(crate) const KEEPS_NOTHING: &str =
    "this browser window keeps no files: it may be private, or its site storage may be turned off";

pub(crate) struct StoreFiles {
    store: FileStore,
    transfers: BrowserTransferRoot,
}

impl StoreFiles {
    pub(crate) fn new(store: FileStore, transfers: BrowserTransferRoot) -> Self {
        Self { store, transfers }
    }

    /// Where uploads are staged: under the store's home, so a purge takes them too.
    fn staging(&self) -> PathBuf {
        Path::new(&self.store.home).join(self.transfers.path())
    }

    fn received(&self) -> PathBuf {
        Path::new(&self.store.home).join(SDK_FILE_TRANSFER_SUBDIR)
    }

    /// Removes what nothing can ask an agent that has just started for: uploads are not carried
    /// over a restart, and copies of shared files fetched before it are fetched again.
    #[cfg(any(target_arch = "wasm32", test))]
    pub(crate) async fn clear_leftovers(&self) -> Result<(), String> {
        self.remove_staged_dir(&self.staging()).await?;
        let pulled = self
            .received()
            .join(citadel_user::backend::file_store::PULLED_SUBDIR);
        self.remove_staged_dir(&pulled).await
    }

    fn confined(&self, saved: &Path) -> bool {
        let root = self.received();
        saved.starts_with(root) && saved.components().all(|c| c != Component::ParentDir)
    }
}

/// What uploads may take together when the browser does not say how much room this site has
/// left (a Safari worker has no `navigator.storage`): the smallest quota a browser gives a site.
const ROOM_WHEN_UNSAID: u64 = 1 << 30;

impl StoreFiles {
    /// Whether `bytes` fit beside the `promised` bytes of uploads still coming in.
    async fn room_beside(&self, promised: u64, bytes: u64) -> Result<(), String> {
        let (left, said) = match self.store.io.available_bytes().await {
            Ok(Some(left)) => (left, true),
            Ok(None) => (ROOM_WHEN_UNSAID, false),
            Err(e) => {
                citadel_sdk::logging::warn!(target: "citadel", "[FILES] this browser's room for the site could not be read: {e}; allowing {}", in_words(ROOM_WHEN_UNSAID));
                (ROOM_WHEN_UNSAID, false)
            }
        };
        let left = left.saturating_sub(promised);
        if left >= bytes {
            return Ok(());
        }
        Err(match said {
            true => format!(
                "this file does not fit: it needs {} and this browser has {} left \
                 for this site. Free some space and try again.",
                in_words(bytes),
                in_words(left)
            ),
            false => format!(
                "this file does not fit: it needs {}, and this browser does not say how much \
                 space it has, so files are kept here only up to {} at a time ({} free now).",
                in_words(bytes),
                in_words(ROOM_WHEN_UNSAID),
                in_words(left)
            ),
        })
    }
}

/// Clears what an agent that stopped left in `backend`'s store and no agent can use: uploads
/// staged under `root`, and fetched copies.
#[cfg(target_arch = "wasm32")]
pub async fn clear_leftovers(
    backend: &citadel_sdk::prelude::BackendType,
    root: &BrowserTransferRoot,
) -> Result<(), String> {
    match backend.file_store() {
        Some(store) => StoreFiles::new(store, root.clone()).clear_leftovers().await,
        None => Ok(()),
    }
}

/// A count of bytes as a person reads it.
fn in_words(bytes: u64) -> String {
    const UNITS: [(&str, u64); 3] = [("GB", 1 << 30), ("MB", 1 << 20), ("KB", 1 << 10)];
    match UNITS.iter().find(|(_, unit)| bytes >= *unit) {
        Some((name, unit)) => format!("{:.1} {name}", bytes as f64 / *unit as f64),
        None => format!("{bytes} bytes"),
    }
}

#[async_trait]
impl Presence for StoreFiles {
    async fn holds(&self, path: &Path) -> bool {
        self.store.io.stat(&path.to_string_lossy()).await.is_ok()
    }
}

#[async_trait]
impl AgentFiles for StoreFiles {
    async fn stage(&self, file_name: &str, total: u64) -> Result<StagedFile, String> {
        let (reservation, promised) = Reservation::new(self.transfers.in_flight().clone(), total);
        self.room_beside(promised, total).await?;
        let dir = self.staging().join(Uuid::new_v4().to_string());
        let path = dir.join(sanitize_file_name(file_name, "upload"));
        let io = &self.store.io;
        io.create_dir_all(&dir.to_string_lossy())
            .await
            .map_err(|e| e.into_string())?;
        let writer = io
            .create_streaming_writer(&path.to_string_lossy())
            .await
            .map_err(|e| e.into_string())?;
        Ok(StagedFile::new(dir, path, writer, reservation))
    }

    async fn room_for(&self, bytes: u64) -> Result<(), String> {
        self.room_beside(0, bytes).await
    }

    async fn source(&self, path: &Path) -> Result<Box<dyn ObjectSource>, String> {
        let path = path.to_string_lossy().into_owned();
        let object = StoredObject::open(self.store.io.clone(), path).await;
        Ok(Box::new(object.map_err(|e| e.into_string())?))
    }

    async fn identify(&self, path: &Path) -> Option<FileIdentity> {
        let stat = self.store.io.stat(&path.to_string_lossy()).await.ok()?;
        Some(FileIdentity::in_store(stat.len, stat.modified_ms))
    }

    async fn read_received(
        &self,
        saved: &Path,
        expected: &FileIdentity,
        offset: u64,
        max_len: u32,
    ) -> Result<(u64, Vec<u8>), String> {
        if !self.confined(saved) {
            return Err("the pulled file is outside the agent's transfer directory".into());
        }
        let path = saved.to_string_lossy();
        let stat = self.store.io.stat(&path).await;
        let stat = stat.map_err(|e| format!("the pulled file is gone: {e}"))?;
        if FileIdentity::in_store(stat.len, stat.modified_ms) != *expected {
            return Err(crate::kernel::requests::file::confinement::PULL_REPLACED.into());
        }
        let len = plan_chunk(stat.len, offset, max_len)?;
        let data = self.store.io.read_range(&path, offset, len).await;
        let data = data.map_err(|e| format!("could not read the pulled file: {e}"))?;
        match data.len() == len {
            true => Ok((stat.len, data)),
            false => Err("the pulled file changed while it was read".into()),
        }
    }

    async fn remove_file(&self, path: &Path) -> Result<(), String> {
        let removed = self.store.io.remove_file(&path.to_string_lossy()).await;
        removed.map_err(|e| e.into_string())
    }

    async fn remove_staged_dir(&self, dir: &Path) -> Result<(), String> {
        let dir = dir.to_string_lossy();
        let there = self.store.io.exists(&dir).await;
        if !there.map_err(|e| e.into_string())? {
            return Ok(());
        }
        let removed = self.store.io.remove_dir_all(&dir).await;
        removed.map_err(|e| e.into_string())
    }

    /// Each group is read from the store when its turn comes.
    fn sends_survive_removal(&self) -> bool {
        false
    }
}

#[cfg(test)]
#[path = "store_tests.rs"]
mod tests;
