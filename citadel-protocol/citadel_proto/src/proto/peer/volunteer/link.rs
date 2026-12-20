//! A managed pair's part in the volunteer data plane (VOLUNTEER-RELAY.md §2.4a): where its framed
//! routes send the tunnel frames they receive, and which QUIC connection is its leg now. Made
//! once per pair, when both ends are at `PEER_RELAY_SINCE`; every route the pair attaches carries
//! a clone, and the pair's serve loop (`pair`) takes the other ends.

use bytes::Bytes;
use citadel_io::tokio::sync::{mpsc, watch};
use citadel_types::proto::volunteer::Leg;
use citadel_wire::exports::Connection;
use citadel_wire::quic::QUIC_DATAGRAM_SEND_BUFFER_BYTES;
use citadel_wire::udp_traversal::peer_relay::TunnelOutlet;

use std::net::SocketAddr;

use crate::proto::misc::udp_internal_interface::{LinkDemux, QuicUdpSocketConnector, TunnelFrames};

/// Tunnel frames a pair's routes received and its serve loop has not taken yet, past which newer
/// ones are shed.
pub(crate) const FRAME_BACKLOG: usize = 1024;

/// What a framed route of the pair carries: where its tunnel frames go, and where it says it has
/// become the pair's live route.
#[derive(Clone)]
pub(crate) struct VolunteerLink {
    pub(crate) frames: TunnelFrames,
    legs: watch::Sender<Option<Connection>>,
}

/// The serve loop's ends of a [`VolunteerLink`].
pub(crate) struct LinkEnds {
    pub(crate) frames: mpsc::Receiver<Bytes>,
    pub(crate) legs: watch::Receiver<Option<Connection>>,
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
        let _ = self.legs.send_replace(Some(conn));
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

#[cfg(test)]
#[path = "link_tests.rs"]
mod tests;
