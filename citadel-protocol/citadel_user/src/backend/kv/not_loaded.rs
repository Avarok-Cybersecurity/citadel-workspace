//! Accounts this start found on disk and could not load. Each keeps its files, and is not an
//! account the store never had, at this start or a later one: whoever would put another in its place asks first.

use super::accounts::{slot_paths, KvAccounts};
use crate::hypernode_account::CNAC_SERIALIZED_EXTENSION;
use crate::misc::AccountError;

impl KvAccounts {
    /// Notes that `cid` is on disk and not loaded, and answers the load with no account.
    pub(super) fn not_loaded<A>(&self, cid: u64) -> Result<Option<A>, AccountError> {
        let _first = self.unloaded.lock().insert(cid);
        Ok(None)
    }

    /// Whether every file of the account named `stem` reads. One that does is what it is; one that
    /// does not may be whole, and read at the next start.
    pub(super) async fn files_read(&self, stem: &str) -> bool {
        let [one, two] = slot_paths(stem);
        for path in [one, two, format!("{stem}.{CNAC_SERIALIZED_EXTENSION}")] {
            let read = match self.io.exists(&path).await {
                Ok(true) => self.io.read_file(&path).await.map(drop),
                Ok(false) => Ok(()),
                Err(err) => Err(err),
            };
            if let Err(err) = read {
                log::error!(target: "citadel", "{path} could not be read: {err}");
                return false;
            }
        }
        true
    }

    /// Sets what is on disk of `cid`, which did not load, aside for another record of it; refused
    /// while its files do not read. Nothing of it is deleted.
    pub(crate) async fn make_way(&self, cid: u64, stem: &str) -> Result<(), AccountError> {
        if !self.files_read(stem).await {
            return Err(AccountError::msg(format!("account {cid}'s files cannot be read now")));
        }
        let cell = self.cell(cid);
        let mut held = cell.lock().await;
        *held = None;
        let mut kept = self.set_aside(stem).await?;
        let whole_file = format!("{stem}.{CNAC_SERIALIZED_EXTENSION}");
        kept.extend(self.set_file_aside(&whole_file).await?);
        log::warn!(target: "citadel", "Account {cid} did not load and is taken from another copy; its own files are kept as {kept:?}");
        Ok(())
    }

    pub(crate) fn accounts_not_loaded(&self) -> Vec<u64> {
        let mut cids: Vec<u64> = self.unloaded.lock().iter().copied().collect();
        cids.sort_unstable();
        cids
    }
}
