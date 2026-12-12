//! The server operations on the wire: what a device's C2S channel carries for
//! forwarding, the device directory and the mailbox (part 2.3), beside whatever
//! else that channel carries.
//!
//! Every frame starts with `SERVER_FRAME_TAG`, then the versioned CBOR of
//! part 3.1. The tag is a byte no JSON text and no bare envelope starts with,
//! so a server can tell these frames from its other traffic by one byte.

use super::mailbox::{Expired, StoreError};
use crate::ids::{Cid, Cursor, DeviceId, Ttl};
use crate::path::{Batch, Deposit, DeviceKey, DeviceSet, ForwardOutcome, SignedRevocations};
use crate::wire::{decode_versioned, encode_versioned, SealedEnvelope, WireError};
use alloc::vec::Vec;
use minicbor::{Decode, Encode};

/// Not `{`, not JSON whitespace, not `wire::WIRE_VERSION`.
pub const SERVER_FRAME_TAG: u8 = 0xC5;

/// Whose conversation a deposit belongs to. The notifier decides from it: `Direct` is pushed,
/// `Group` is not.
///
/// What may be pushed, by owner decision: a direct message and, since 2026-12-10, an invitation
/// to a group. Both are deposited `Direct`, as the same content-free wake, so neither the server
/// nor the push service can tell one from the other. A message in a group is never pushed.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Encode, Decode)]
pub enum Conversation {
    #[n(0)]
    Direct,
    #[n(1)]
    Group,
}

#[derive(Clone, Debug, PartialEq, Eq, Encode, Decode)]
pub enum Op {
    #[n(0)]
    Forward {
        #[n(0)]
        to: DeviceId,
        #[n(1)]
        env: SealedEnvelope,
        #[n(2)]
        conversation: Conversation,
    },
    #[n(1)]
    Devices {
        #[n(0)]
        cid: Cid,
    },
    #[n(2)]
    Deposit {
        #[n(0)]
        to: DeviceId,
        #[n(1)]
        env: SealedEnvelope,
        #[n(2)]
        ttl: Option<Ttl>,
        #[n(3)]
        conversation: Conversation,
    },
    #[n(3)]
    Take {
        #[n(0)]
        after: Cursor,
        #[n(1)]
        max: u32,
    },
    #[n(4)]
    Ack {
        #[n(0)]
        up_to: Cursor,
    },
    /// This device's long-term key, for the directory (part 3.6).
    #[n(5)]
    Publish {
        #[n(0)]
        key: DeviceKey,
    },
}

#[derive(Clone, Debug, PartialEq, Eq, Encode, Decode)]
pub enum Answer {
    #[n(0)]
    Forwarded(#[n(0)] ForwardOutcome),
    /// Field 1 was added after field 0 shipped: a decoder that predates it skips it, and an
    /// answer that predates it decodes as `None`.
    #[n(1)]
    Devices(#[n(0)] DeviceSet, #[n(1)] Option<SignedRevocations>),
    #[n(2)]
    Deposited(#[n(0)] Deposit),
    #[n(3)]
    Taken(#[n(0)] Batch),
    #[n(4)]
    Acked,
    #[n(5)]
    Published,
}

/// Why the server did not do what was asked. Typed, so the sender sees it.
#[derive(Clone, Debug, PartialEq, Eq, Encode, Decode)]
pub enum Refusal {
    #[n(0)]
    Store(#[n(0)] StoreError),
    /// The envelope names a sender other than this session's device, or a
    /// recipient other than the one the operation names.
    #[n(1)]
    NotYours,
    #[n(2)]
    Malformed,
    /// The published key is larger than the server accepts.
    #[n(3)]
    KeyTooLarge {
        #[n(0)]
        max: u64,
    },
    /// This server hosts no mailbox.
    #[n(4)]
    Unavailable,
    /// The session sent more than its server's rate limit allows; try later.
    #[n(5)]
    RateLimited,
    /// The published key is not the session device's own: why, in words.
    #[n(6)]
    KeyNotVouched(#[n(0)] alloc::string::String),
}

#[derive(Clone, Debug, PartialEq, Eq, Encode, Decode)]
pub enum ServerFrame {
    #[n(0)]
    Request {
        #[n(0)]
        id: u64,
        #[n(1)]
        op: Op,
    },
    #[n(1)]
    Reply {
        #[n(0)]
        id: u64,
        #[n(1)]
        answer: Result<Answer, Refusal>,
    },
    /// An envelope another device forwarded to this one, live.
    #[n(2)]
    Forwarded(#[n(0)] SealedEnvelope),
    /// One of this device's deposits expired before its recipient acked it.
    #[n(3)]
    Expired(#[n(0)] Expired),
}

impl ServerFrame {
    pub fn encode(&self) -> Vec<u8> {
        let mut out = alloc::vec![SERVER_FRAME_TAG];
        out.extend(encode_versioned(self));
        out
    }

    pub fn decode(bytes: &[u8]) -> Result<Self, WireError> {
        match bytes.split_first() {
            Some((&SERVER_FRAME_TAG, rest)) => decode_versioned(rest),
            Some(_) => Err(WireError::Malformed),
            None => Err(WireError::Empty),
        }
    }
}

/// The reply refusing the request in `frame`, without a service: for a server
/// that cannot answer it at all. `None` if `frame` is not a request.
pub fn refuse(frame: &[u8], refusal: Refusal) -> Option<Vec<u8>> {
    match ServerFrame::decode(frame) {
        Ok(ServerFrame::Request { id, .. }) => Some(
            ServerFrame::Reply {
                id,
                answer: Err(refusal),
            }
            .encode(),
        ),
        _ => None,
    }
}

/// Whether `bytes` is a server-operation frame rather than other traffic.
pub fn is_server_frame(bytes: &[u8]) -> bool {
    bytes.first() == Some(&SERVER_FRAME_TAG)
}

#[cfg(test)]
#[path = "proto_tests.rs"]
mod tests;
