//! The server's per-device mailbox (part 3.3): sealed envelopes held for a
//! recipient device until it acks them, bounded by a quota and a TTL cap that
//! the operator states (PCND: none of them has a default).

use crate::ids::{Cid, Cursor, DeviceId, Instant, MessageId, Ttl};
use crate::path::{Batch, Deposit, DeviceKey, Held};
use crate::wire::SealedEnvelope;
use alloc::string::String;
use alloc::vec::Vec;
use minicbor::{Decode, Encode};

/// What a mailbox may hold. Every field is required.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct Quota {
    /// Items one recipient device may hold.
    pub device_items: u64,
    /// Encoded envelope bytes one recipient device may hold.
    pub device_bytes: u64,
    /// Items every device together may hold.
    pub total_items: u64,
    /// Encoded envelope bytes every device together may hold.
    pub total_bytes: u64,
}

/// The mailbox's configuration, as the workspace TOML states it.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct MailboxLimits {
    /// The cap every deposit's TTL is clamped to (M2).
    pub max_ttl_ms: u64,
    /// The largest device key a device may publish (a signed ML-KEM key).
    pub max_key_bytes: u64,
    /// The most items one `take` answers with, whatever the device asks for.
    pub max_take: u32,
    pub quota: Quota,
}

/// Which bound a deposit would have crossed.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Encode, Decode)]
pub enum QuotaKind {
    #[n(0)]
    DeviceItems,
    #[n(1)]
    DeviceBytes,
    #[n(2)]
    TotalItems,
    #[n(3)]
    TotalBytes,
}

#[derive(Clone, Debug, PartialEq, Eq, Encode, Decode)]
pub enum StoreError {
    /// Refused at the door; nothing was stored and nothing was dropped.
    #[n(0)]
    OverQuota {
        #[n(0)]
        which: QuotaKind,
        #[n(1)]
        cap: u64,
    },
    /// The device never published a key, so nobody can seal to it.
    #[n(1)]
    UnknownDevice(#[n(0)] DeviceId),
    #[n(2)]
    Io(#[n(0)] String),
}

/// An item whose expiry passed before its device acked it.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Encode, Decode)]
pub struct Expired {
    #[n(0)]
    pub id: MessageId,
    #[n(1)]
    pub from_device: DeviceId,
    #[n(2)]
    pub to_device: DeviceId,
}

/// `min(sender_ttl.unwrap_or(max), max)`, from `now` (part 3.3, M2).
pub fn expires_at(now: Instant, sender_ttl: Option<Ttl>, max_ttl_ms: u64) -> Instant {
    now.plus(sender_ttl.map_or(max_ttl_ms, |t| t.0.min(max_ttl_ms)))
}

/// The bytes a deposit counts against the quota: its encoded frame, which
/// every store can measure the same way.
pub fn item_bytes(env: &SealedEnvelope) -> u64 {
    Held::Envelope(env.clone()).bytes()
}

/// Where the mailbox and the device directory are kept. Each operation is
/// atomic; `take` never deletes, only `ack` does.
pub trait MailboxStore {
    /// Idempotent on the envelope's id: a repeat answers the first deposit.
    async fn deposit(
        &self,
        to: DeviceId,
        env: SealedEnvelope,
        expires_at: Instant,
    ) -> Result<Deposit, StoreError>;
    async fn take(&self, dev: DeviceId, after: Cursor, max: u32) -> Result<Batch, StoreError>;
    /// Deletes everything at or below `up_to`, atomically.
    async fn ack(&self, dev: DeviceId, up_to: Cursor) -> Result<(), StoreError>;
    /// Removes every item whose expiry is at or before `now`. Each expired
    /// envelope leaves a receipt in its sender device's mailbox, if that
    /// device has one, held until `receipts_until`; a receipt that expires
    /// leaves nothing. Returns a receipt per expired envelope.
    async fn expire(
        &self,
        now: Instant,
        receipts_until: Instant,
    ) -> Result<Vec<Expired>, StoreError>;
    /// Records `dev`'s published key, replacing an earlier one.
    async fn publish(&self, dev: DeviceId, key: DeviceKey) -> Result<(), StoreError>;
    /// Every device of `cid` that published a key.
    async fn devices(&self, cid: Cid) -> Result<Vec<(DeviceId, DeviceKey)>, StoreError>;
}
