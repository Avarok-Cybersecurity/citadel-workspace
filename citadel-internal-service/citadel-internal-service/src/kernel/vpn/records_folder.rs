//! Where an account's exit writes its connection records (docs/plans/vpn/
//! 19-connection-records.md §19.7): beside the agent's own accounts.

use citadel_sdk::prelude::BackendType;
use std::path::{Path, PathBuf};

/// The folder in the agent's own that holds one for each account that shares its line.
const RECORDS: &str = "vpn-connection-records";

/// `None` for an agent that keeps its accounts in no folder: nobody can be recorded there.
pub(super) fn records_folder(backend: &BackendType, account: u64) -> Option<PathBuf> {
    match backend {
        BackendType::Filesystem(dir) => {
            Some(Path::new(dir).join(RECORDS).join(account.to_string()))
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_account_has_a_folder_of_its_own_where_the_agent_has_one() {
        let on_disk = BackendType::Filesystem("/data".into());
        let folder = |account| records_folder(&on_disk, account).unwrap();
        assert_eq!(folder(7), Path::new("/data/vpn-connection-records/7"));
        assert_ne!(folder(7), folder(8));
        assert_eq!(records_folder(&BackendType::InMemory, 7), None);
    }
}
