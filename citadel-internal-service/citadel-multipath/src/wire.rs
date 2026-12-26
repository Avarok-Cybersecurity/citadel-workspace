//! What crosses a link: one sealed envelope per frame, CBOR behind a version
//! byte so a new field never breaks an old reader (part 3.1).

use crate::ids::{DeviceId, MessageId, Seq, Ttl};
use crate::link::Frame;
use alloc::vec::Vec;
use minicbor::{Decode, Encode};

pub const WIRE_VERSION: u8 = 1;

#[derive(Copy, Clone, Debug, PartialEq, Eq, Encode, Decode)]
pub enum Kind {
    /// Application data, ordered by `seq`.
    #[n(0)]
    Data,
    /// "Everything from you up to this seq is delivered." Cumulative, so it
    /// carries no seq of its own and is never ordered or deduplicated.
    #[n(1)]
    Ack,
    /// Stands in for a Data envelope whose TTL ran out before its recipient
    /// acknowledged it. Same id and seq, no body: it keeps the seq run dense,
    /// so the recipient's strict ordering never waits on a message that is
    /// not coming. Sealed like data, so no relay can forge one.
    #[n(2)]
    Expired,
}

impl Kind {
    /// Whether depositing an envelope of this kind for an offline device wakes it. Only data: a
    /// tombstone says a message expired unread (that message woke the device once), and an ack
    /// that the device's own messages were delivered. What may be pushed is a direct message or
    /// an invitation (server/proto.rs `Conversation`), and neither of those is one.
    pub fn wakes_its_device(self) -> bool {
        self == Kind::Data
    }
}

/// Everything about an envelope except its ciphertext. Sealing binds it as
/// associated data, so a relay cannot move a ciphertext to another id or seq.
#[derive(Clone, Debug, PartialEq, Eq, Encode, Decode)]
pub struct Header {
    #[n(0)]
    pub id: MessageId,
    #[n(1)]
    pub from_device: DeviceId,
    #[n(2)]
    pub to_device: DeviceId,
    #[n(3)]
    pub seq: Seq,
    #[n(4)]
    pub kind: Kind,
    #[n(5)]
    pub ttl: Option<Ttl>,
}

#[derive(Clone, Debug, PartialEq, Eq, Encode, Decode)]
pub struct SealedEnvelope {
    #[n(0)]
    pub header: Header,
    #[cbor(n(1), with = "minicbor::bytes")]
    pub ct: Vec<u8>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum WireError {
    Empty,
    UnknownVersion(u8),
    Malformed,
}

impl Header {
    /// The bytes a seal binds as associated data.
    pub fn aad(&self) -> Vec<u8> {
        encode_versioned(self)
    }
}

impl SealedEnvelope {
    pub fn to_frame(&self) -> Frame {
        Frame(encode_versioned(self))
    }

    pub fn from_frame(frame: &Frame) -> Result<Self, WireError> {
        decode_versioned(&frame.0)
    }
}

/// The plaintext of an ack: the receiver's delivered frontier for the sender.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Encode, Decode)]
pub struct AckBody {
    #[n(0)]
    pub up_to: Seq,
}

impl AckBody {
    pub fn encode(&self) -> Vec<u8> {
        encode_versioned(self)
    }

    pub fn decode(bytes: &[u8]) -> Result<Self, WireError> {
        decode_versioned(bytes)
    }
}

pub(crate) fn encode_versioned<T: Encode<()>>(value: &T) -> Vec<u8> {
    let mut out = alloc::vec![WIRE_VERSION];
    // Writing into a Vec cannot fail; an error here is a bug in a derive.
    minicbor::encode(value, &mut out).expect("encoding into a Vec is infallible");
    out
}

pub(crate) fn decode_versioned<'b, T: Decode<'b, ()>>(bytes: &'b [u8]) -> Result<T, WireError> {
    let (&version, body) = bytes.split_first().ok_or(WireError::Empty)?;
    if version != WIRE_VERSION {
        return Err(WireError::UnknownVersion(version));
    }
    minicbor::decode(body).map_err(|_| WireError::Malformed)
}
