//! What the server tells a session, unasked, about an account's device listing: only that it
//! changed. Which devices it now lists, and which are revoked, the session reads again through
//! `Op::Devices` and judges under the account's pinned identity, as for any listing: the notice
//! is a trigger, never an authority.
//!
//! The audience is the live sessions that fetched that account's listing (`Router::watch`): the
//! only holders of it a server can know of. A device whose session began after it last fetched a
//! listing reads its listings again when the session starts; between them they cover every holder.
//!
//! A notice frame starts with `LISTING_NOTICE_TAG`, not `SERVER_FRAME_TAG`: an agent that predates
//! it hands the frame to its windows as other traffic, where it is ignored, instead of failing the
//! server operation it is waiting on.

use super::service::Router;
use crate::ids::Cid;
use crate::wire::{decode_versioned, encode_versioned, WireError};
use alloc::vec::Vec;
use minicbor::{Decode, Encode};

/// Not `{`, not JSON whitespace, not `wire::WIRE_VERSION`, not `SERVER_FRAME_TAG`.
pub const LISTING_NOTICE_TAG: u8 = 0xC6;

/// `cid`'s device listing changed: a device published its key, or the account revoked devices.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Encode, Decode)]
pub struct ListingChanged {
    #[n(0)]
    pub cid: Cid,
}

impl ListingChanged {
    pub fn encode(&self) -> Vec<u8> {
        let mut out = alloc::vec![LISTING_NOTICE_TAG];
        out.extend(encode_versioned(self));
        out
    }

    /// `None` for a frame that is not a listing notice; `Some(Err)` for one that is malformed.
    pub fn decode(bytes: &[u8]) -> Option<Result<Self, WireError>> {
        match bytes.split_first() {
            Some((&LISTING_NOTICE_TAG, rest)) => Some(decode_versioned(rest)),
            _ => None,
        }
    }
}

/// Tell every live session holding `cid`'s listing that it changed. A session that will not take
/// the frame reads its listings again when its next session starts.
pub fn tell_watchers<R: Router>(router: &R, cid: Cid) {
    let frame = ListingChanged { cid }.encode();
    for session in router.watchers(cid) {
        router.forward(session, frame.clone());
    }
}
