//! A native pair's QUIC routes in the volunteer data plane: the one reader of a framed route's
//! datagrams, and a leg over its connection.

use bytes::Bytes;
use citadel_types::proto::volunteer::Leg;
use citadel_wire::exports::Connection;
use citadel_wire::quic::QUIC_DATAGRAM_SEND_BUFFER_BYTES;
use citadel_wire::udp_traversal::peer_relay::TunnelOutlet;
use std::net::SocketAddr;

use super::{LiveRoute, VolunteerLink};
use crate::proto::misc::udp_internal_interface::{LinkDemux, QuicUdpSocketConnector};

impl VolunteerLink {
    /// `conn` is now the pair's live route.
    pub(crate) fn live(&self, conn: Connection) {
        self.set_live(LiveRoute::Quic(conn));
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
