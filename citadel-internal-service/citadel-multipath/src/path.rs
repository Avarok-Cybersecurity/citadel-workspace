//! Paths: what the messenger can reach through a link (part 2.3).

use crate::ids::{Cid, Cursor, DeviceId, Instant, Pointer, Ttl};
use crate::link::{FrameLink, LinkError};
use crate::plan::Presence;
use crate::server::Expired;
use crate::wire::{decode_versioned, encode_versioned, SealedEnvelope, WireError};
use alloc::vec::Vec;
use minicbor::{Decode, Encode};

/// Direct to one device of the recipient.
pub trait PeerPath: FrameLink {
    fn device(&self) -> DeviceId;
}

/// A device's long-term public key, as published in the device directory.
#[derive(Clone, Debug, PartialEq, Eq, Encode, Decode)]
#[cbor(transparent)]
pub struct DeviceKey(#[cbor(n(0), with = "minicbor::bytes")] pub Vec<u8>);

#[derive(Clone, Debug, PartialEq, Eq, Encode, Decode)]
pub struct DeviceEntry {
    #[n(0)]
    pub device: DeviceId,
    #[n(1)]
    pub key: DeviceKey,
    #[n(2)]
    pub presence: Presence,
}

/// Every device of one account, with keys and presence.
#[derive(Clone, Debug, Default, PartialEq, Eq, Encode, Decode)]
#[cbor(transparent)]
pub struct DeviceSet(#[n(0)] pub Vec<DeviceEntry>);

/// An account's revocation list as its identity signed it, served with its directory so a sender
/// judges the listed devices against it rather than trusting the list (part 3.6). Opaque here:
/// the sender's `DeviceCrypto` decodes and verifies it.
#[derive(Clone, Debug, PartialEq, Eq, Encode, Decode)]
#[cbor(transparent)]
pub struct SignedRevocations(#[cbor(n(0), with = "minicbor::bytes")] pub Vec<u8>);

/// What the directory says of one account: its devices, and the revocation list its server
/// holds for it (`None` when the account published none, or the server keeps none).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Listing {
    pub devices: DeviceSet,
    pub revocations: Option<SignedRevocations>,
}

/// A durable deposit, and the expiry the server actually applied.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Encode, Decode)]
pub struct Deposit {
    #[n(0)]
    pub pointer: Pointer,
    #[n(1)]
    pub expires_at: Instant,
}

/// What a forwarder did with an envelope: handed it to the device live, or
/// decided the device is offline and deposited it (M5).
#[derive(Copy, Clone, Debug, PartialEq, Eq, Encode, Decode)]
pub enum ForwardOutcome {
    #[n(0)]
    Forwarded,
    #[n(1)]
    Stored(#[n(0)] Deposit),
}

/// One item a device's mailbox holds: an envelope sealed to it, or the
/// server's receipt that one of this device's own deposits expired unread
/// (part 3.3). Receipts are taken and acked like envelopes, so a crash
/// between take and ack delivers them again.
#[derive(Clone, Debug, PartialEq, Eq, Encode, Decode)]
pub enum Held {
    #[n(0)]
    Envelope(#[n(0)] SealedEnvelope),
    #[n(1)]
    Expired(#[n(0)] Expired),
}

impl Held {
    /// Versioned CBOR, for a store that keeps items as bytes.
    pub fn encode(&self) -> Vec<u8> {
        encode_versioned(self)
    }

    pub fn decode(bytes: &[u8]) -> Result<Self, WireError> {
        decode_versioned(bytes)
    }

    /// What the item counts against the mailbox's byte totals: its encoding.
    pub fn bytes(&self) -> u64 {
        match self {
            Held::Envelope(env) => env.to_frame().0.len() as u64,
            Held::Expired(receipt) => encode_versioned(receipt).len() as u64,
        }
    }
}

/// Items taken from this device's mailbox, in cursor order.
#[derive(Clone, Debug, Default, PartialEq, Eq, Encode, Decode)]
#[cbor(transparent)]
pub struct Batch(#[n(0)] pub Vec<(Cursor, Held)>);

/// Hands an envelope to its device now if the device is reachable, and
/// deposits it in the device's mailbox if not (M5). "Relay" is kept for the
/// SDK's transports (`P2pPath::Turn`, `P2pPath::ServerRelay`); this is not one.
pub trait Forwarder {
    type Error: LinkError;
    async fn forward(
        &mut self,
        to: DeviceId,
        env: SealedEnvelope,
    ) -> Result<ForwardOutcome, Self::Error>;
}

/// The device directory: every device of an account, with keys and presence, and the account's
/// revocation list as the server holds it.
pub trait Directory {
    type Error: LinkError;
    async fn devices(&mut self, cid: Cid) -> Result<Listing, Self::Error>;
}

/// Store-and-forward for devices that are not reachable now. Deposits go to
/// any device; `take` and `ack` act on the caller's own device's mailbox.
///
/// No link is required: the in-page agent's local store, a tenant's Durable
/// Object, a self-hosted server or anything else can be a mailbox.
pub trait Mailbox {
    type Error: LinkError;
    /// Idempotent on the envelope's `MessageId`.
    async fn deposit(
        &mut self,
        to: DeviceId,
        env: SealedEnvelope,
        ttl: Option<Ttl>,
    ) -> Result<Deposit, Self::Error>;
    /// Never deletes: an item stays until `ack` covers it.
    async fn take(&mut self, after: Cursor, max: u32) -> Result<Batch, Self::Error>;
    async fn ack(&mut self, up_to: Cursor) -> Result<(), Self::Error>;
}

/// A connection to a server that offers every capability: forwarding, the
/// directory and the mailbox, plus the frames forwarded TO this device, which
/// arrive through `recv`. Implemented for anything that has all four.
pub trait ServerPath: FrameLink + Forwarder + Directory + Mailbox {}

impl<T: FrameLink + Forwarder + Directory + Mailbox> ServerPath for T {}

/// Where the notification subsystem reaches a device (Web Push, APNs, FCM).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PushTarget(pub Vec<u8>);

/// An instruction plus preview, sealed to the recipient device (part 3.5).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SealedNotice(pub Vec<u8>);

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum NotifyOutcome {
    Accepted,
    /// The target is gone for good; the server unregisters it.
    TargetGone,
}

/// The notification subsystem, as the SERVER sees it. Clients never push.
pub trait NotifyPath {
    type Error: LinkError;
    async fn notify(
        &mut self,
        to: &PushTarget,
        notice: SealedNotice,
    ) -> Result<NotifyOutcome, Self::Error>;
}

/// A node with no notification subsystem says so explicitly. Never a default.
#[derive(Copy, Clone, Debug)]
pub struct NoNotify;

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct NoNotifyError;

impl LinkError for NoNotifyError {
    fn is_down(&self) -> bool {
        true
    }
}

impl NotifyPath for NoNotify {
    type Error = NoNotifyError;

    async fn notify(
        &mut self,
        _: &PushTarget,
        _: SealedNotice,
    ) -> Result<NotifyOutcome, NoNotifyError> {
        Err(NoNotifyError)
    }
}
