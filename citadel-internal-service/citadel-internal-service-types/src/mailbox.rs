//! The device mailbox on the UI wire (citadel-multipath's messenger, one per signed-in session):
//! send to every device of one or more accounts, take what arrived, commit what was kept, and
//! read the messenger's state. A device is its account's CID with the device id it signed in as
//! (32 lowercase hex characters). Bodies cross as bytes; nothing here is key material.

use crate::plaintext_debug_fmt;
use custom_debug::Debug;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[cfg(feature = "typescript")]
use ts_rs::TS;

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct MailboxDevice {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub device_hex: String,
}

/// Where one device's copy stands when the send returns; delivery is confirmed later, as a
/// receipt in a `MailboxTaken`.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum MailboxOutcome {
    /// Handed to a live path.
    Sent,
    /// Deposited in the device's mailbox on the server.
    Stored,
    /// No path now; it goes out when one comes up.
    Held,
    /// A path refused it; tried again on schedule.
    Retrying,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct MailboxDelivery {
    pub device: MailboxDevice,
    pub outcome: MailboxOutcome,
}

/// Why no copy was sealed to a device the server listed. The sender's own check, under the
/// account's pinned identity and its newest revocation list.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum MailboxUnverified {
    /// The account's identity is not pinned on this device.
    Unpinned,
    /// Its certificate is not the account identity's, or names another device.
    Certificate,
    /// Its certified device key did not sign its published mailbox key.
    MailboxKey,
    /// The account revoked it.
    Revoked,
    /// Its published key does not parse.
    Malformed,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct MailboxSkipped {
    pub device: MailboxDevice,
    pub reason: MailboxUnverified,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct MailboxSent {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    /// The message's id, the same for every copy.
    pub id_hex: String,
    pub deliveries: Vec<MailboxDelivery>,
    /// Listed devices that were sent nothing, and why.
    pub skipped: Vec<MailboxSkipped>,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct MailboxItem {
    pub from: MailboxDevice,
    pub id_hex: String,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub seq: u64,
    #[cfg_attr(feature = "typescript", ts(type = "Uint8Array"))]
    #[debug(with = plaintext_debug_fmt)]
    #[serde(with = "crate::wire_bytes")]
    pub body: Vec<u8>,
}

/// One of this device's messages, by the device it was sent to.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct MailboxReceipt {
    pub device: MailboxDevice,
    pub id_hex: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct MailboxTaken {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    /// In order per sender. Keep them, then `MailboxCommit`: until then nothing is
    /// acknowledged, so a crash re-delivers rather than loses.
    pub items: Vec<MailboxItem>,
    /// Messages of ours the recipient device has acknowledged.
    pub delivered: Vec<MailboxReceipt>,
    /// Messages of ours whose time to live ran out before the device took them.
    pub expired: Vec<MailboxReceipt>,
    pub request_id: Option<Uuid>,
}

/// The highest seq kept from one sender device.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct MailboxPosition {
    pub from: MailboxDevice,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub seq: u64,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct MailboxCommitted {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct MailboxState {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    /// This session's device.
    pub device: MailboxDevice,
    /// Copies still waiting for their device's acknowledgement.
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub pending: u64,
    pub request_id: Option<Uuid>,
}

/// Why a mailbox request was refused. A send refused here minted nothing and queued nothing.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum MailboxRefusal {
    /// This agent runs no messenger (its binary configured none).
    NotConfigured,
    /// The session is not signed in, or holds no account key or mailbox key.
    NotReady,
    /// The server could not say which devices an account has.
    NoDirectory {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
    },
    /// An account has no device to send to.
    NoDevices {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
    },
    /// An account lists devices, but none verifies under its pinned identity.
    NoVerifiedDevices {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cid: u64,
        skipped: Vec<MailboxSkipped>,
    },
    /// The server served a revocation list older than one this device already saw for the
    /// account: it may be hiding a revocation.
    StaleRevocations {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        kept: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        served: u64,
    },
    /// The server served a revocation list the account's identity did not sign.
    RevocationsUnverified,
    NoRecipients,
    TooManyRecipients {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        devices: u64,
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cap: u64,
    },
    OutboxFull {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cap: u64,
    },
    OutboxBytesFull {
        #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
        cap: u64,
    },
    /// A device's published key did not check under its account's pinned identity, or an
    /// item did not open.
    Crypto,
    /// The account state, the outbox store or the server failed.
    Io,
    /// Sent and queued, but not stored durably: a restart before its ack would lose it.
    NotDurable,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct MailboxFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub refusal: MailboxRefusal,
    pub message: String,
    pub request_id: Option<Uuid>,
}
