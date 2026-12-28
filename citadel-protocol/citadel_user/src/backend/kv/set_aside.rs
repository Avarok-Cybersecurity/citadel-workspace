//! Setting aside a record store whose records make no account: its slot files leave the names the
//! loader reads, with their bytes kept beside them, so that nothing written later (the node's own
//! account is made again at every start it is absent) overwrites what they hold.

use super::accounts::{slot_paths, KvAccounts};
use crate::misc::AccountError;
use std::path::Path;

/// What a set-aside slot file's name adds to the slot's: an extension the loader never reads.
const SET_ASIDE: &str = "unreadable";

impl KvAccounts {
    /// Moves `stem`'s slot files (`<dir><cid>.ckvN`) to `<dir><cid>.ckvN.unreadable`, numbered
    /// past any copy set aside before, and returns where. An empty slot holds nothing to keep and
    /// is only removed. The store must be closed.
    pub(super) async fn set_aside(&self, stem: &str) -> Result<Vec<String>, AccountError> {
        let mut kept = Vec::new();
        for path in slot_paths(stem) {
            kept.extend(self.set_file_aside(&path).await?);
        }
        Ok(kept)
    }

    pub(super) async fn set_file_aside(&self, path: &str) -> Result<Option<String>, AccountError> {
        if !self.io.exists(path).await? {
            return Ok(None);
        }
        let bytes = self.io.read_file(path).await?;
        let mut kept = None;
        if !bytes.is_empty() {
            let to = self.free_name(path).await?;
            self.io.write_file(&to, &bytes).await?;
            kept = Some(to);
        }
        self.io.remove_file(path).await?;
        Ok(kept)
    }

    /// Notes the account a file set aside at an earlier start was of (not_loaded.rs).
    pub(super) fn note_set_aside(&self, path: &str) {
        let name = Path::new(path).file_name().and_then(|name| name.to_str());
        let mut parts = name.unwrap_or_default().split('.');
        let (cid, _slot, last) = (parts.next(), parts.next(), parts.next());
        if let (Some(Ok(cid)), Some(true)) = (
            cid.map(str::parse::<u64>),
            last.map(|last| last.starts_with(SET_ASIDE)),
        ) {
            let _first = self.unloaded.lock().insert(cid);
        }
    }

    /// `<path>.unreadable`, or `<path>.unreadable-<n>` for the first `n` not taken.
    async fn free_name(&self, path: &str) -> Result<String, AccountError> {
        let first = format!("{path}.{SET_ASIDE}");
        if !self.io.exists(&first).await? {
            return Ok(first);
        }
        for n in 1u32.. {
            let next = format!("{first}-{n}");
            if !self.io.exists(&next).await? {
                return Ok(next);
            }
        }
        Err(AccountError::msg(format!("no free name to set {path} aside")))
    }
}
