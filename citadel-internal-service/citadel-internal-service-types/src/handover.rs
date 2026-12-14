//! Handing accounts between the installed agent and the in-page agent
//! (citadel-internal-service docs/AGENT-HANDOVER.md).
//!
//! Records are typed: a request names a kind of record and, for an account's own, its CID. It
//! never names a path. None of these belongs to a session: `cid` is always 0.

use crate::secret_debug_fmt;
use custom_debug::Debug as SecretDebug;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[cfg(feature = "typescript")]
use ts_rs::TS;

/// Which record. One per account for an account's file and its kept session; one per agent for
/// the rest.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum AccountRecordKey {
    // Variants are only appended (their bincode tags cross the wire); import order is `Ord`'s.
    RevfsVault,
    Identity,
    PeerPins,
    /// The SDK's account file: credentials, peers, the device signing key.
    Account {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
    },
    /// The account's mailbox key pair on this device: its secret never leaves the device, but
    /// moves between its two agents with the account.
    MailboxKey {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
    },
    /// A signed-in session's resume credential, as the in-page agent keeps it.
    KeptSession {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
    },
    /// The device standings book: which accounts this device is certified for, and its device
    /// sign-ins.
    DeviceStandings,
    /// What a window keeps in the agent's own record (CID 0): the saved-account list, contact
    /// requests in flight, passkey records. Exported only when the request asks
    /// (`ExportAccountRecords::with_page_values`), so an agent or page from before it never
    /// receives a kind it cannot read.
    PageValues,
}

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

/// When a record was last written: under which lease, and which write under it. Ordered by
/// `lease`, then `seq`; the newer one wins a merge.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct RecordGeneration {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub lease: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub seq: u64,
}

#[derive(Serialize, Deserialize, SecretDebug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct AccountRecord {
    pub key: AccountRecordKey,
    pub generation: RecordGeneration,
    /// The record as its store keeps it; `None` when it was removed (a signed-out session, a
    /// deleted account), so the removal reaches the other agent too. Secret: never logged.
    #[cfg_attr(feature = "typescript", ts(type = "Uint8Array | null"))]
    #[debug(with = secret_debug_fmt)]
    #[serde(with = "crate::wire_bytes::option")]
    pub bytes: Option<Vec<u8>>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum LeaseHolder {
    InstalledAgent,
    InPageAgent,
}

/// Which agent may write the accounts, until when.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct WriterLease {
    pub holder: LeaseHolder,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub generation: u64,
    /// Unix milliseconds.
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub expires_at_ms: u64,
}

/// Every record one agent holds, with the lease it knows of.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct AccountRecords {
    pub lease: Option<WriterLease>,
    pub records: Vec<AccountRecord>,
}

/// What an import does with the lease.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum LeaseIntent {
    /// The importing agent becomes the writer (a page handing over to it), for `ttl_ms`.
    TakeLease {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        ttl_ms: u64,
    },
    /// The importing agent records the sender's lease and stays a follower (a mirror).
    FollowLease,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum HandoverRefusal {
    /// Two different records under one generation: two agents wrote under one lease.
    TwoWriters,
    /// Another agent holds an unexpired lease.
    LeaseHeld,
    /// Asked on a connection that is not an admitted browser page or the in-page agent's own.
    NotAPage,
    /// FollowLease with no lease to follow.
    NoLeaseToFollow,
    /// No longer answered: an importer adds the other agent's RE-VFS vault keys to its own and
    /// seals each account's roots again at its next sign-in. Kept so an older agent's answer
    /// still reads.
    VaultDiffers,
    /// The store could not be read or written.
    Store,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct AccountRecordsExported {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub records: AccountRecords,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct AccountRecordsImported {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub lease: WriterLease,
    /// The records that were newer than the importer's and were written: kinds and CIDs, never
    /// their contents.
    pub written: Vec<AccountRecordKey>,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct WriterLeaseState {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub lease: Option<WriterLease>,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct HandoverFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub reason: HandoverRefusal,
    pub message: String,
    pub request_id: Option<Uuid>,
}

#[cfg(test)]
mod tests {
    use super::AccountRecordKey::*;

    // Control: rank DeviceStandings after the accounts (as its declaration is) → this fails.
    #[test]
    fn records_import_in_dependency_order_not_declaration_order() {
        let mut keys = vec![
            KeptSession { cid: 7 },
            DeviceStandings,
            MailboxKey { cid: 7 },
            Account { cid: 8 },
            Account { cid: 7 },
            PageValues,
            PeerPins,
            Identity,
            RevfsVault,
        ];
        keys.sort();
        assert_eq!(
            keys,
            vec![
                RevfsVault,
                Identity,
                PeerPins,
                DeviceStandings,
                Account { cid: 7 },
                Account { cid: 8 },
                MailboxKey { cid: 7 },
                KeptSession { cid: 7 },
                PageValues,
            ]
        );
    }
}
