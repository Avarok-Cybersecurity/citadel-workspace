//! What the server tells a member's live sessions, unasked, when another member wakes them
//! (wake notices, docs/plans/wake-notifications.md): who, how it asks to be shown, and the wake
//! link a click opens. The agent raises it as a native notice; the page resolves the link through
//! the recipient's own session, as it does a pushed notice's.
//!
//! It names the sender's account, so the agent can show the message text it already holds from
//! that peer, and carries no content: the server holds none to carry.
//!
//! The frame starts with `WAKE_NOTICE_TAG`, not `SERVER_FRAME_TAG`: an agent that predates it
//! hands the frame to its windows as other traffic, where it is ignored.

use crate::ids::Cid;
use crate::wire::{decode_versioned, encode_versioned, WireError};
use alloc::string::String;
use alloc::vec::Vec;
use minicbor::{Decode, Encode};

/// Not `{`, not JSON whitespace, not `wire::WIRE_VERSION`, not `SERVER_FRAME_TAG`, not
/// `LISTING_NOTICE_TAG`.
pub const WAKE_NOTICE_TAG: u8 = 0xC7;

/// How the sender asked the notice to be shown.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Encode, Decode)]
#[cbor(index_only)]
pub enum WakeStyle {
    #[n(0)]
    Basic,
    /// Stays until dismissed where the platform allows.
    #[n(1)]
    Persistent,
    #[n(2)]
    Call,
}

/// `sender` woke the session's account: open `token`, a wake link for that account alone, until
/// `expires_at_ms`.
#[derive(Clone, Debug, PartialEq, Eq, Encode, Decode)]
pub struct WakeArrived {
    #[n(0)]
    pub sender: Cid,
    #[n(1)]
    pub sender_name: String,
    #[n(2)]
    pub style: WakeStyle,
    #[n(3)]
    pub token: String,
    #[n(4)]
    pub expires_at_ms: u64,
}

impl WakeArrived {
    pub fn encode(&self) -> Vec<u8> {
        let mut out = alloc::vec![WAKE_NOTICE_TAG];
        out.extend(encode_versioned(self));
        out
    }

    /// `None` for a frame that is not a wake notice; `Some(Err)` for one that is malformed.
    pub fn decode(bytes: &[u8]) -> Option<Result<Self, WireError>> {
        match bytes.split_first() {
            Some((&WAKE_NOTICE_TAG, rest)) => Some(decode_versioned(rest)),
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::server::{ListingChanged, LISTING_NOTICE_TAG, SERVER_FRAME_TAG};

    fn wake() -> WakeArrived {
        WakeArrived {
            sender: Cid(42),
            sender_name: "Alice".into(),
            style: WakeStyle::Persistent,
            token: "t".repeat(43),
            expires_at_ms: 1_700_000_000_000,
        }
    }

    #[test]
    fn a_wake_notice_reads_back_as_written() {
        let frame = wake().encode();
        assert_eq!(frame[0], WAKE_NOTICE_TAG);
        assert_eq!(WakeArrived::decode(&frame), Some(Ok(wake())));
    }

    #[test]
    fn other_frames_are_not_wake_notices() {
        assert_ne!(WAKE_NOTICE_TAG, LISTING_NOTICE_TAG);
        assert_ne!(WAKE_NOTICE_TAG, SERVER_FRAME_TAG);
        let listing = ListingChanged { cid: Cid(1) }.encode();
        assert_eq!(WakeArrived::decode(&listing), None);
        assert_eq!(WakeArrived::decode(b"{\"workspace\":1}"), None);
        assert_eq!(WakeArrived::decode(&[]), None);
    }

    #[test]
    fn a_truncated_wake_notice_is_malformed() {
        let frame = wake().encode();
        let cut = &frame[..frame.len() - 3];
        assert!(matches!(WakeArrived::decode(cut), Some(Err(_))));
    }
}
