//! A browser's private file system in memory, for tests of what is kept in one. Paths are joined
//! with `/` on every system, as a browser's are.
//!
//! It keeps OPFS's order of events: `createWritable()` on `getFileHandle({create: true})` lists the
//! file at once, empty, and only `close()` swaps the new contents in.

use async_trait::async_trait;
use citadel_user::backend::file_io::{AsyncStreamWriter, DirEntry, FileIO};
use citadel_user::misc::AccountError;
use parking_lot::Mutex;
use std::collections::BTreeMap;

#[derive(Default)]
pub(crate) struct OpfsStore {
    pub(crate) files: Mutex<BTreeMap<String, Vec<u8>>>,
    /// Writes open their file and then never reach `close()`.
    pub(crate) cut_short: Mutex<bool>,
}

#[async_trait]
impl FileIO for OpfsStore {
    async fn create_dir_all(&self, _path: &str) -> Result<(), AccountError> {
        Ok(())
    }
    async fn write_file(&self, path: &str, data: &[u8]) -> Result<(), AccountError> {
        let _listed = self.files.lock().entry(path.to_string()).or_default();
        if *self.cut_short.lock() {
            std::future::pending::<()>().await;
        }
        let _old = self.files.lock().insert(path.to_string(), data.to_vec());
        Ok(())
    }
    async fn read_file(&self, path: &str) -> Result<Vec<u8>, AccountError> {
        self.files
            .lock()
            .get(path)
            .cloned()
            .ok_or_else(|| AccountError::msg("absent"))
    }
    async fn remove_file(&self, path: &str) -> Result<(), AccountError> {
        let _gone = self.files.lock().remove(path);
        Ok(())
    }
    async fn remove_dir_all(&self, _path: &str) -> Result<(), AccountError> {
        unreachable!("records never remove a directory")
    }
    async fn read_dir(&self, path: &str) -> Result<Vec<DirEntry>, AccountError> {
        let prefix = format!("{path}/");
        Ok(self
            .files
            .lock()
            .keys()
            .filter(|key| {
                key.strip_prefix(&prefix)
                    .is_some_and(|rest| !rest.contains('/'))
            })
            .map(|key| DirEntry {
                path: key.clone(),
                is_file: true,
                extension: None,
            })
            .collect())
    }
    async fn create_streaming_writer(
        &self,
        _path: &str,
    ) -> Result<Box<dyn AsyncStreamWriter>, AccountError> {
        unreachable!("records are written whole")
    }
}
