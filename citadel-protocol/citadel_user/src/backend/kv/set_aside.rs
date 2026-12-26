//! Setting aside a record store whose records make no account: its slot files leave the names the
//! loader reads, with their bytes kept beside them, so that nothing written later (the node's own
//! account is made again at every start it is absent) overwrites what they hold.

use super::accounts::{slot_paths, KvAccounts};
use crate::misc::AccountError;

/// What a set-aside slot file's name adds to the slot's: an extension the loader never reads.
const SET_ASIDE: &str = "unreadable";

impl KvAccounts {
    /// Moves `stem`'s slot files (`<dir><cid>.ckvN`) to `<dir><cid>.ckvN.unreadable`, numbered
    /// past any copy set aside before, and returns where. An empty slot holds nothing to keep and
    /// is only removed. The store must be closed.
    pub(super) async fn set_aside(&self, stem: &str) -> Result<Vec<String>, AccountError> {
        let mut kept = Vec::new();
        for path in slot_paths(stem) {
            if !self.io.exists(&path).await? {
                continue;
            }
            let bytes = self.io.read_file(&path).await?;
            if !bytes.is_empty() {
                let to = self.free_name(&path).await?;
                self.io.write_file(&to, &bytes).await?;
                kept.push(to);
            }
            self.io.remove_file(&path).await?;
        }
        Ok(kept)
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
