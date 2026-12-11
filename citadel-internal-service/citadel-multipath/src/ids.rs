//! Identifiers and quantities shared by every layer.

use minicbor::{Decode, Encode};

/// An account. Every device of one account shares it.
#[derive(Copy, Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Encode, Decode)]
#[cbor(transparent)]
pub struct Cid(#[n(0)] pub u64);

/// One device of an account. Each has its own crypto session (M1). `device` is the device's
/// own id, the one its C2S session signed in as (Citadel-Protocol `device_cert::DeviceId`); the
/// account's first device is all zeros (`FIRST_DEVICE`).
#[derive(Copy, Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Encode, Decode)]
pub struct DeviceId {
    #[n(0)]
    pub cid: Cid,
    #[n(1)]
    pub device: [u8; 16],
}

/// The end-to-end identity of one message: 16 random bytes, chosen by the sender.
#[derive(Copy, Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Encode, Decode)]
#[cbor(transparent)]
pub struct MessageId(#[n(0)] pub [u8; 16]);

/// Position of a message in the stream from one sender device to one recipient
/// device. Dense from 1; 0 means "nothing yet".
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Encode, Decode)]
#[cbor(transparent)]
pub struct Seq(#[n(0)] pub u64);

impl Seq {
    pub const NONE: Seq = Seq(0);

    pub fn next(self) -> Seq {
        Seq(self.0 + 1)
    }
}

/// A recipient device's position in its server mailbox, assigned by the server.
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Encode, Decode)]
#[cbor(transparent)]
pub struct Cursor(#[n(0)] pub u64);

/// Where a deposited item lives: the owner's "pointer to the value".
#[derive(Copy, Clone, Debug, PartialEq, Eq, Encode, Decode)]
pub struct Pointer {
    #[n(0)]
    pub device: DeviceId,
    #[n(1)]
    pub cursor: Cursor,
}

/// Milliseconds on the clock the caller supplies. Only differences matter.
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Encode, Decode)]
#[cbor(transparent)]
pub struct Instant(#[n(0)] pub u64);

impl Instant {
    pub fn plus(self, ms: u64) -> Instant {
        Instant(self.0.saturating_add(ms))
    }
}

/// How long a message may wait undelivered, in milliseconds (M2).
#[derive(Copy, Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Encode, Decode)]
#[cbor(transparent)]
pub struct Ttl(#[n(0)] pub u64);

/// Which path a frame arrived on or left by.
#[derive(Copy, Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum PathId {
    Peer(DeviceId),
    Server,
}
