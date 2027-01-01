//! A pair's part in the volunteer data plane (VOLUNTEER-RELAY.md §2.4a): where its framed routes
//! send the tunnel frames they receive, and which route is its leg now: a QUIC connection, or a
//! WebRTC route's unordered channel. Made once per pair, when both ends are at
//! `PEER_RELAY_SINCE`; every route the pair attaches carries a clone, and the pair's serve loop
//! (`pair`) takes the other ends. A browser's routes are all WebRTC (`rtc_leg`); a native node's
//! may be either (`link_quic`).

use bytes::Bytes;
use citadel_io::tokio::sync::{mpsc, watch};
use std::sync::Arc;

#[cfg(not(target_family = "wasm"))]
use citadel_wire::exports::Connection;

use crate::proto::misc::udp_internal_interface::TunnelFrames;

#[cfg(not(target_family = "wasm"))]
#[path = "link_quic.rs"]
mod quic;
#[path = "rtc_leg.rs"]
mod rtc;

#[cfg(not(target_family = "wasm"))]
pub(crate) use quic::{Framing, QuicLeg};
#[cfg(test)]
pub(crate) use rtc::RTC_LEG_QUEUE;
pub(crate) use rtc::{RtcLeg, RtcWriter, RTC_LEG_DATAGRAM};

/// Tunnel frames a pair's routes received and its serve loop has not taken yet, past which newer
/// ones are shed.
pub(crate) const FRAME_BACKLOG: usize = 1024;

/// The route a pair's leg rides now.
#[derive(Clone, Debug)]
pub(crate) enum LiveRoute {
    #[cfg(not(target_family = "wasm"))]
    Quic(Connection),
    /// A WebRTC route, by its route id, and its framed channel's leg.
    Rtc { route: u64, leg: RtcLeg },
}

/// Which route a leg is, so a replacement is told from the one held.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) enum LegId {
    #[cfg(not(target_family = "wasm"))]
    Quic(usize),
    Rtc(u64),
}

impl LiveRoute {
    pub(crate) fn id(&self) -> LegId {
        match self {
            #[cfg(not(target_family = "wasm"))]
            Self::Quic(conn) => LegId::Quic(conn.stable_id()),
            Self::Rtc { route, .. } => LegId::Rtc(*route),
        }
    }

    pub(crate) fn open(&self) -> bool {
        match self {
            #[cfg(not(target_family = "wasm"))]
            Self::Quic(conn) => conn.close_reason().is_none(),
            Self::Rtc { leg, .. } => leg.open(),
        }
    }

    pub(crate) fn leg(&self) -> super::hubs::plane::SharedLeg {
        match self {
            #[cfg(not(target_family = "wasm"))]
            Self::Quic(conn) => Arc::new(QuicLeg(conn.clone())),
            Self::Rtc { leg, .. } => Arc::new(leg.clone()),
        }
    }
}

/// What a framed route of the pair carries: where its tunnel frames go, and where it says it has
/// become the pair's live route.
#[derive(Clone)]
pub(crate) struct VolunteerLink {
    pub(crate) frames: TunnelFrames,
    legs: watch::Sender<Option<LiveRoute>>,
}

/// The serve loop's ends of a [`VolunteerLink`].
pub(crate) struct LinkEnds {
    pub(crate) frames: mpsc::Receiver<Bytes>,
    pub(crate) legs: watch::Receiver<Option<LiveRoute>>,
}

impl VolunteerLink {
    pub(crate) fn new() -> (Self, LinkEnds) {
        let (frames, frames_rx) = mpsc::channel(FRAME_BACKLOG);
        let (legs, legs_rx) = watch::channel(None);
        let ends = LinkEnds {
            frames: frames_rx,
            legs: legs_rx,
        };
        (Self { frames, legs }, ends)
    }

    /// `route` is now the pair's live route.
    fn set_live(&self, route: LiveRoute) {
        let _ = self.legs.send_replace(Some(route));
    }

    /// The pair has no route of its own now: the one held is let go of.
    pub(crate) fn no_route(&self) {
        let _ = self.legs.send_replace(None);
    }

    /// The WebRTC route `route`, whose framed channel sends through `leg`, is now the live one.
    pub(crate) fn live_rtc(&self, route: u64, leg: RtcLeg) {
        self.set_live(LiveRoute::Rtc { route, leg });
    }
}

#[cfg(all(test, not(target_family = "wasm")))]
#[path = "link_tests.rs"]
mod tests;
