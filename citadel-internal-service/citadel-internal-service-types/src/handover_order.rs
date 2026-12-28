//! The order records are imported in.

use crate::handover::AccountRecordKey;

impl AccountRecordKey {
    /// Where the kind is imported: the vault before the accounts sealed under it, the standings
    /// before any account (a session that signs in with no standing signs as the identity), an
    /// account before the session that signs it in. Then by CID.
    fn import_rank(&self) -> (u8, u64) {
        match *self {
            Self::RevfsVault => (0, 0),
            Self::Identity => (1, 0),
            Self::PeerPins => (2, 0),
            Self::DeviceStandings => (3, 0),
            Self::Account { cid } => (4, cid),
            Self::MailboxKey { cid } => (5, cid),
            Self::KeptSession { cid } => (6, cid),
            Self::PageValues => (7, 0),
            // Before the accounts: one is not replaced until keys that sign it in are stored.
            Self::FileKeys => (0, 1),
        }
    }
}

impl Ord for AccountRecordKey {
    fn cmp(&self, other: &Self) -> std::cmp::Ordering {
        self.import_rank().cmp(&other.import_rank())
    }
}

impl PartialOrd for AccountRecordKey {
    fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }
}
