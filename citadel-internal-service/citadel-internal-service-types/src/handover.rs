//! Handing accounts between the installed agent and the in-page agent
//! (citadel-internal-service docs/AGENT-HANDOVER.md).
//!
//! Records are typed: a request names a kind of record and, for an account's own, its CID. It
//! never names a path. None of these belongs to a session: `cid` is always 0.

use crate::{secret_debug_fmt, RemovalNote, SettledRemoval, UnsentApart};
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
    /// The file keys of the installed agent's accounts, every one each account ever had here,
    /// which a browser signs in with. Sent only when the request asks
    /// (`ExportAccountRecords::with_file_keys`). A browser gives them back too, to an agent that
    /// greets with `lends_file_keys`: one that lost its data signs in with them.
    FileKeys,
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
    /// The accounts deleted in the browser while the installed agent was away. Absent from an older
    /// page.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub removed: Option<Vec<RemovalNote>>,
    /// Of the notes this connection brought, those the installed agent needs no more. Absent from
    /// an older agent.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub settled: Option<Vec<SettledRemoval>>,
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

/// What a refusal is about, where its reason alone does not say. Beside the reason, never a new
/// one: a page from before a reason could not read the answer that carries it.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum HandoverRefusalDetail {
    /// The page did not ask for file keys: it is older than this agent, and must reload.
    PageOutdated,
    /// The installed agent lends its records, and never gives them away.
    LendsOnly,
    /// The accounts are being sealed again; the next copy is answered.
    Resealing,
    /// The browser's accounts belong to another identity than this agent's.
    AnotherIdentity,
    /// This agent does not check which user a connection comes from, on this system or as it
    /// was started, so it lends its records to none.
    NotOnThisSystem,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct AccountRecordsExported {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub records: AccountRecords,
    pub request_id: Option<Uuid>,
    /// The accounts this copy does not carry because the agent cannot read them now. They are
    /// not removed: the asker keeps what it has of them. Absent from an older agent.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(type = "Array<bigint> | null", optional = nullable))]
    pub left_out: Option<Vec<u64>>,
    /// The accounts this copy does not carry because this connection has not shown it has them
    /// (`AccountProof`, or a sign-in on it). Kept as in `left_out`. Absent from an older agent.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(type = "Array<bigint> | null", optional = nullable))]
    pub not_proved: Option<Vec<u64>>,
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
    /// Every account the importer holds after it, so an asker can say of one the copy left out
    /// whether an earlier copy is still here. Absent from an older agent.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(type = "Array<bigint> | null", optional = nullable))]
    pub holds: Option<Vec<u64>>,
    /// The accounts a browser kept its own copy of, because it holds a recovery root the installed
    /// agent does not. The asker gives this browser's records to that agent, which adds the root,
    /// and mirrors again. Absent from an older agent.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(type = "Array<bigint> | null", optional = nullable))]
    pub kept_own: Option<Vec<u64>>,
    /// What only this browser can send. Absent from an older agent.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub unsent_apart: Option<Vec<UnsentApart>>,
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
    /// Absent from an older agent, and `None` where the reason says it all.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub detail: Option<HandoverRefusalDetail>,
}

#[cfg(test)]
#[path = "handover_tests.rs"]
mod tests;
