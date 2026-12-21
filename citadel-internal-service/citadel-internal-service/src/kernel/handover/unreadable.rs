//! An account whose record cannot be read now does not stop the export of the others. It is left
//! out, named in the log, and is not a removal: the other agent keeps its copy (manifest.rs keeps
//! quiet about a record absent for a reason other than its removal). One such account used to fail
//! every mirror and every hand-back, for every account of the device.

use super::ports::Stored;
use citadel_internal_service_types::AccountRecordKey;
use citadel_sdk::logging::warn;
use std::collections::BTreeSet;

/// One account's read: its CID, its username (for the log), and its record or why not.
pub(crate) type AccountRead = (u64, String, Result<Option<Vec<u8>>, String>);

/// The records read, and the CIDs whose read failed, each named in the log.
pub(crate) fn readable(reads: Vec<AccountRead>) -> (Stored, BTreeSet<u64>) {
    let mut stored = Stored::new();
    let mut unreadable = BTreeSet::new();
    for (cid, username, read) in reads {
        match read {
            Ok(Some(bytes)) => drop(stored.insert(AccountRecordKey::Account { cid }, bytes)),
            Ok(None) => {}
            Err(why) => {
                warn!(target: "citadel", "Account {cid} ({username}) cannot be read for the handover, so this export leaves it out and both agents keep their copy: {why}");
                let _new = unreadable.insert(cid);
            }
        }
    }
    (stored, unreadable)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_unreadable_account_is_left_out_and_the_others_are_read() {
        let (stored, unreadable) = readable(vec![
            (
                7,
                "alice".into(),
                Err("record inner/stolen is not stored".into()),
            ),
            (9, "bob".into(), Ok(Some(b"bob".to_vec()))),
            (11, "carol".into(), Ok(None)),
        ]);
        let read: Vec<_> = stored.keys().copied().collect();
        assert_eq!(read, vec![AccountRecordKey::Account { cid: 9 }]);
        assert_eq!(unreadable.into_iter().collect::<Vec<_>>(), vec![7]);
    }
}
