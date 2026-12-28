//! LatticeDB's storage as files of a folder: one file per page and per metadata value. A file is
//! replaced whole or not at all, which is what the write-ahead log needs to survive a cut-off.

use crate::fs::{within, Backend, Filesystem};
use lattice_core::storage::{LatticeStorage, Page, StorageError, StorageResult};
use lattice_core::wal::WAL_HEADER_KEY;
use std::io::{self, ErrorKind};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

/// A LatticeDB storage in `dir` of a folder. Clones are one handle.
///
/// **One handle writes at a time.** The host's stores have no compare-and-swap, so two open
/// handles cannot both be right; a handle whose log was moved on by another one is told so
/// ([`StorageError::ReadOnly`]) before it writes, and has to open the database again. The check
/// and the write are two steps: two handles writing in the same few milliseconds are not caught.
#[derive(Clone, Debug)]
pub struct FolderStorage<F> {
    fs: F,
    dir: PathBuf,
    /// The log's header as this handle last read or wrote it.
    header: Arc<Mutex<Option<Vec<u8>>>>,
}

fn storage_error(e: io::Error) -> StorageError {
    match e.kind() {
        ErrorKind::StorageFull | ErrorKind::QuotaExceeded => StorageError::CapacityExceeded,
        ErrorKind::ReadOnlyFilesystem | ErrorKind::PermissionDenied => StorageError::ReadOnly,
        _ => StorageError::Io {
            message: e.to_string(),
        },
    }
}

fn found<T>(result: io::Result<T>) -> StorageResult<Option<T>> {
    match result {
        Ok(value) => Ok(Some(value)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(storage_error(e)),
    }
}

impl<F: Backend> FolderStorage<F> {
    /// Storage in `dir`, which is made if it is not there.
    pub async fn open(fs: &F, dir: impl AsRef<Path>) -> io::Result<FolderStorage<F>> {
        let dir = dir.as_ref().to_path_buf();
        fs.create_dir_all(&dir).await?;
        Ok(FolderStorage {
            fs: fs.clone(),
            dir,
            header: Arc::default(),
        })
    }

    fn meta(&self, key: &str) -> PathBuf {
        within(&self.dir, format!("m-{}", crate::blob::hex(key.as_bytes())))
    }

    fn page(&self, id: u64) -> PathBuf {
        within(&self.dir, format!("p-{id:016x}"))
    }

    fn header(&self) -> MutexGuard<'_, Option<Vec<u8>>> {
        self.header.lock().unwrap_or_else(|held| held.into_inner())
    }

    /// `ReadOnly` when another handle wrote to the log since this one read or wrote it.
    async fn still_ours(&self) -> StorageResult<()> {
        let now = found(self.fs.read(self.meta(WAL_HEADER_KEY)).await)?;
        if now == *self.header() {
            return Ok(());
        }
        Err(StorageError::ReadOnly)
    }
}

#[cfg_attr(not(target_arch = "wasm32"), async_trait::async_trait)]
#[cfg_attr(target_arch = "wasm32", async_trait::async_trait(?Send))]
impl<F: Backend> LatticeStorage for FolderStorage<F> {
    async fn get_meta(&self, key: &str) -> StorageResult<Option<Vec<u8>>> {
        let value = found(self.fs.read(self.meta(key)).await)?;
        if key == WAL_HEADER_KEY {
            *self.header() = value.clone();
        }
        Ok(value)
    }

    async fn set_meta(&self, key: &str, value: &[u8]) -> StorageResult<()> {
        self.still_ours().await?;
        let written = self.fs.write(self.meta(key), value).await;
        written.map_err(storage_error)?;
        if key == WAL_HEADER_KEY {
            *self.header() = Some(value.to_vec());
        }
        Ok(())
    }

    async fn delete_meta(&self, key: &str) -> StorageResult<()> {
        self.still_ours().await?;
        found(self.fs.remove_file(self.meta(key)).await).map(|_| ())
    }

    async fn read_page(&self, page_id: u64) -> StorageResult<Page> {
        let page = found(self.fs.read(self.page(page_id)).await)?;
        page.ok_or(StorageError::PageNotFound { page_id })
    }

    async fn write_page(&self, page_id: u64, data: &[u8]) -> StorageResult<()> {
        self.still_ours().await?;
        self.fs
            .write(self.page(page_id), data)
            .await
            .map_err(storage_error)
    }

    async fn page_exists(&self, page_id: u64) -> StorageResult<bool> {
        self.fs
            .exists(self.page(page_id))
            .await
            .map_err(storage_error)
    }

    async fn delete_page(&self, page_id: u64) -> StorageResult<()> {
        self.still_ours().await?;
        found(self.fs.remove_file(self.page(page_id)).await).map(|_| ())
    }

    /// Nothing: every write above is kept once it answers.
    async fn sync(&self) -> StorageResult<()> {
        Ok(())
    }
}
