//! A managed pair's part in the volunteer data plane (VOLUNTEER-RELAY.md §2.4a): where its framed
//! routes send the tunnel frames they receive, and which route is its leg now: a QUIC connection,
//! or a WebRTC route's unordered channel. Made once per pair, when both ends are at
//! `PEER_RELAY_SINCE`; every route the pair attaches carries a clone, and the pair's serve loop
//! (`pair`) takes the other ends.

use bytes::Bytes;
use citadel_io::tokio::sync::{mpsc, watch};
use citadel_types::proto::volunteer::Leg;
use citadel_wire::exports::Connection;
use citadel_wire::quic::QUIC_DATAGRAM_SEND_BUFFER_BYTES;
use citadel_wire::udp_traversal::peer_relay::TunnelOutlet;
use std::sync::Arc;

use std::net::SocketAddr;

use crate::proto::misc::udp_internal_interface::{LinkDemux, QuicUdpSocketConnector, TunnelFrames};

/// Tunnel frames a pair's routes received and its serve loop has not taken yet, past which newer
/// ones are shed.
pub(crate) const FRAME_BACKLOG: usize = 1024;

/// The largest datagram a WebRTC leg carries. Its channel takes up to 64 KiB, but SCTP fragments
/// anything past one packet and loses the lot with one fragment, so a leg reports what fits one
/// packet on a 1280-byte IPv6 path after the DTLS, SCTP and UDP headers.
pub(crate) const RTC_LEG_DATAGRAM: usize = 1252;

/// The route a pair's leg rides now.
#[derive(Clone, Debug)]
pub(crate) enum LiveRoute {
    Quic(Connection),
    /// A WebRTC route, by its route id, and its framed channel's sender.
    Rtc {
        route: u64,
        leg: RtcLeg,
    },
}

/// Which route a leg is, so a replacement is told from the one held.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) enum LegId {
    Quic(usize),
    Rtc(u64),
}

impl LiveRoute {
    pub(crate) fn id(&self) -> LegId {
        match self {
            Self::Quic(conn) => LegId::Quic(conn.stable_id()),
            Self::Rtc { route, .. } => LegId::Rtc(*route),
        }
    }

    pub(crate) fn open(&self) -> bool {
        match self {
            Self::Quic(conn) => conn.close_reason().is_none(),
            Self::Rtc { leg, .. } => !leg.0.is_closed(),
        }
    }

    pub(crate) fn leg(&self) -> super::hubs::plane::SharedLeg {
        match self {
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

    /// `conn` is now the pair's live route.
    pub(crate) fn live(&self, conn: Connection) {
        let _ = self.legs.send_replace(Some(LiveRoute::Quic(conn)));
    }

    /// The WebRTC route `route`, whose framed channel sends through `leg`, is now the live one.
    pub(crate) fn live_rtc(&self, route: u64, leg: RtcLeg) {
        let _ = self.legs.send_replace(Some(LiveRoute::Rtc { route, leg }));
    }
}

/// A framed route's own part: the pair's link, and the one reader of its connection.
#[derive(Clone)]
pub(crate) struct Framing {
    pub(crate) link: VolunteerLink,
    pub(crate) demux: LinkDemux,
}

impl Framing {
    /// Starts reading `conn`'s datagrams for `link`.
    pub(crate) fn start(conn: &Connection, link: VolunteerLink) -> Self {
        let demux = LinkDemux::start(conn, link.frames.clone());
        Self { link, demux }
    }

    /// The route's UDP connector, receiving from its demux.
    pub(crate) fn connector(&self, conn: Connection, local: SocketAddr) -> QuicUdpSocketConnector {
        QuicUdpSocketConnector::framed(conn, local, &self.demux)
    }
}

/// A leg over a live route's QUIC connection: a frame is one datagram, already framed.
#[derive(Clone, Debug)]
pub(crate) struct QuicLeg(pub(crate) Connection);

impl Leg for QuicLeg {
    fn backlog(&self) -> (usize, usize) {
        let space = self.0.datagram_send_buffer_space();
        let capacity = QUIC_DATAGRAM_SEND_BUFFER_BYTES;
        (capacity.saturating_sub(space), capacity)
    }

    fn send(&self, frame: Bytes) -> bool {
        self.0.send_datagram(frame).is_ok()
    }
}

impl TunnelOutlet for QuicLeg {
    fn send(&self, frame: Bytes) -> std::io::Result<()> {
        self.0.send_datagram(frame).map_err(std::io::Error::other)
    }
}

/// Frames a WebRTC leg holds for its channel. The channel itself takes two at a time for its
/// driver; a QUIC sender's initial window (about a dozen datagrams) arrives in one burst, before
/// the driver runs, so the leg holds a burst and hands it on as the channel takes each.
pub(crate) const RTC_LEG_QUEUE: usize = 32;

/// A leg over a WebRTC route's framed unordered channel: a frame is one message, queued here and
/// handed to the channel with its backpressure. The backlog is counted in messages, not bytes;
/// the plane reads only the ratio.
#[derive(Clone, Debug)]
pub(crate) struct RtcLeg(mpsc::Sender<Vec<u8>>);

impl RtcLeg {
    /// A leg sending on `channel`, until either the leg or the channel is gone.
    pub(crate) fn spawn(channel: mpsc::Sender<Vec<u8>>) -> Self {
        let (queue, mut queued) = mpsc::channel::<Vec<u8>>(RTC_LEG_QUEUE);
        spawn!(async move {
            while let Some(frame) = queued.recv().await {
                if channel.send(frame).await.is_err() {
                    return;
                }
            }
        });
        Self(queue)
    }
}

impl Leg for RtcLeg {
    fn backlog(&self) -> (usize, usize) {
        let most = self.0.max_capacity();
        (most - self.0.capacity(), most)
    }

    fn send(&self, frame: Bytes) -> bool {
        self.0.try_send(frame.into()).is_ok()
    }
}

impl TunnelOutlet for RtcLeg {
    fn send(&self, frame: Bytes) -> std::io::Result<()> {
        self.0.try_send(frame.into()).map_err(std::io::Error::other)
    }
}

#[cfg(test)]
#[path = "link_tests.rs"]
mod tests;
