//! The control messages of volunteer relaying (VOLUNTEER-RELAY.md §2.2, §2.3). Each travels
//! end-to-end encrypted on a pair's existing channel, and only to a peer at or above
//! `PEER_RELAY_SINCE`; the server never sees one. None names a third party the receiver does not
//! already know: B learns C only because A asked for C, and C learns A's tunnel only because A
//! announced it with a nonce B cannot read.

use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::proto::PathClasses;

/// A single-use, 32-byte random value binding a tunnel to the requester↔target session. The
/// caller draws it from a CSPRNG; the cores never generate one.
pub type RelayNonce = [u8; 32];

/// Roughly how much room a volunteer has left: coarse, so it reveals little about its load.
#[derive(Copy, Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub enum Headroom {
    Low,
    Medium,
    High,
}

/// Which scope a volunteer serves, without naming a node: a peer learns only whether to ask.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum AdvertScope {
    SameWorkspace,
    TrustedNode,
}

/// "I may forward, and roughly how much room I have." Never carries a peer list (§2.2).
#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct VolunteerAdvert {
    pub seq: u64,
    pub volunteer: bool,
    pub scope: AdvertScope,
    pub headroom: Headroom,
}

/// The volunteer→target round-trip time, quantised before it leaves the volunteer.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub enum RttBucket {
    Under20Ms,
    Under50Ms,
    Under100Ms,
    Under250Ms,
    Over250Ms,
}

impl RttBucket {
    pub fn of(rtt: Duration) -> Self {
        match rtt.as_millis() {
            0..=19 => Self::Under20Ms,
            20..=49 => Self::Under50Ms,
            50..=99 => Self::Under100Ms,
            100..=249 => Self::Under250Ms,
            _ => Self::Over250Ms,
        }
    }
}

/// One control message. The sender is always the peer on whose channel it arrives, so no
/// message names its own sender.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum VolunteerControl {
    /// Requester → target, on their own channel: "a tunnel through `forwarder` with nonce `n`
    /// is coming". The target holds it for [`INTENT_LIFETIME`](super::INTENT_LIFETIME).
    RelayIntent {
        attempt_id: u64,
        forwarder: u64,
        nonce: RelayNonce,
    },
    /// Requester → volunteer.
    TunnelRequest {
        req_id: u64,
        target: u64,
        classes: PathClasses,
        est_kbps: u32,
        nonce: RelayNonce,
    },
    /// Volunteer → target. The volunteer is identified by the channel it arrives on.
    TunnelOffer {
        offer_id: u64,
        from: u64,
        classes: PathClasses,
        nonce: RelayNonce,
        tid: u32,
    },
    /// Target → volunteer.
    TunnelAccept { offer_id: u64 },
    /// Target → volunteer. Never forwarded to the requester as such.
    TunnelDecline { offer_id: u64 },
    /// Volunteer → requester.
    TunnelReady {
        req_id: u64,
        tid: u32,
        peer_rtt: Option<RttBucket>,
        mtu: u16,
    },
    /// Volunteer → requester: the same answer for every refusal, after a jittered delay.
    Unavailable { req_id: u64 },
    /// Either end → volunteer.
    TunnelClose { tid: u32 },
    /// Volunteer → each direct peer at most once per [`ADVERT_INTERVAL`](super::ADVERT_INTERVAL).
    Advert(VolunteerAdvert),
    /// Volunteer → each direct peer at the VPN tag's version, on every change and again each
    /// [`ADVERT_INTERVAL`](super::ADVERT_INTERVAL): whether it relays VPN frames now. Last wins.
    VpnRelay { on: bool },
}
