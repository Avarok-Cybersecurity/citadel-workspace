//! A route kept as the connection's warm standby (topology P3c), and what brings it back into
//! service: each attached route carries a [`RouteRevival`] (its path, its relay, its QUIC
//! connection and its datagram facts). When a move leaves the route while a call holds the
//! connection it is kept warm, carrying nothing (`moves`); when the connection's current route is
//! then lost, the standby takes its place at once (`StateContainerInner::promote_warm_standby`),
//! and [`Promoted::revive`] restarts what the route needs to carry the call: its measurement and
//! its datagram channel, which reaches the application on `PeerChannel::take_restored_udp`.
//!
//! While it waits, the standby is measured from its own QUIC counters ([`measure`]). Its round
//! trip comes from the keep-alive the warm route exchanges anyway (one PING each way per
//! `DirectPathPolicy::probe_interval`, each acknowledged), so the measurement adds no packet to
//! the wire: reading local counters sends nothing. The keep-alive itself, which the owner's
//! keep-warm decision pays for, is about 70 bytes per packet with its IP, UDP and TURN headers,
//! so roughly 70 B/s each way at the production 2 s interval, its acknowledgements included.
//! The reading runs only while it is wanted (`p2p_standby::probe_wanted`).

use std::net::SocketAddr;
use std::time::Duration;

use citadel_crypt::ratchets::Ratchet;
use citadel_types::proto::LinkSample;
use citadel_wire::exports::Connection;
use citadel_wire::udp_traversal::hole_punched_socket::TargettedSocketAddr;

use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::misc::udp_internal_interface::{QuicUdpSocketConnector, UdpSplittableTypes};
use crate::proto::peer::p2p_path::{P2pPath, P2pPathCell, P2pRoute};
use crate::proto::peer::p2p_path_quality::RouteQuality;
use crate::proto::peer::volunteer::link::Framing;
use crate::proto::remote::Ticket;
use crate::proto::session::CitadelSession;
use crate::proto::state_container::VirtualConnectionType;
use crate::proto::traffic::meter::RouteMeter;

/// How often a wanted standby's counters are read: as often as its keep-alive refreshes them.
pub(crate) const MEASURE_EVERY: Duration = super::sampler::SAMPLE_EVERY;

/// What a route needs to be brought back into service after waiting as a standby.
#[derive(Clone)]
pub(crate) struct RouteRevival {
    pub(crate) route: P2pRoute,
    pub(crate) quality: RouteQuality,
    pub(crate) quic: Connection,
    /// Where this end's packets go first (`RouteFacts::first_hop`).
    pub(crate) first_hop: Option<SocketAddr>,
    pub(crate) local_addr: SocketAddr,
    pub(crate) meter: RouteMeter,
    /// The route's volunteer framing, when its pair frames its datagrams.
    pub(crate) framing: Option<Framing>,
    /// The datagram channel's facts, when the connection carries one.
    pub(crate) udp: Option<UdpRevival>,
}

#[derive(Clone)]
pub(crate) struct UdpRevival {
    pub(crate) v_conn: VirtualConnectionType,
    pub(crate) addr: TargettedSocketAddr,
    pub(crate) ticket: Ticket,
}

impl RouteRevival {
    pub(crate) fn leg(&self) -> P2pPath {
        self.route.path()
    }

    /// Whether the route's QUIC connection is still open.
    pub(crate) fn alive(&self) -> bool {
        self.quic.close_reason().is_none()
    }
}

/// A standby that has just replaced the connection's lost route, for the caller (which holds
/// the session) to restart.
pub(crate) struct Promoted {
    /// The promoted route's id: its datagram channel is loaded for it.
    pub(crate) route_id: u64,
    pub(crate) revival: Box<RouteRevival>,
    pub(crate) cell: P2pPathCell,
}

impl Promoted {
    /// Starts the measurement of `peer_cid`'s promoted route and, when the connection carries one, its
    /// datagram channel: the call follows it.
    pub(crate) fn revive<R: Ratchet, T: PlatformOps>(
        self,
        session: &CitadelSession<R, T>,
        peer_cid: u64,
    ) {
        let route_id = self.route_id;
        let RouteRevival {
            quic,
            first_hop,
            local_addr,
            meter,
            udp,
            framing,
            ..
        } = *self.revival;
        super::sampler::spawn(self.cell.clone(), quic.clone());
        let rebinder = session.session_manager.local_rebinder();
        let pair = session.use_toward(peer_cid);
        let foothold = first_hop.map(|hop| rebinder.foothold(hop, pair));
        super::follow::spawn(self.cell, quic.clone(), foothold);
        if let Some(framing) = &framing {
            framing.link.live(quic.clone());
        }
        if let Some(udp) = udp {
            let conn = match &framing {
                Some(framing) => framing.connector(quic, local_addr),
                None => QuicUdpSocketConnector::new(quic, local_addr),
            }
            .metered(meter);
            T::spawn_udp_socket_loader(
                session.clone(),
                udp.v_conn,
                UdpSplittableTypes::Quic(conn),
                udp.addr,
                udp.ticket,
                Some(route_id),
                None,
            );
        }
    }
}

/// What a standby is measured from: its transport's own counters.
pub(crate) trait StandbyCounters: Send + 'static {
    fn closed(&self) -> bool;
    /// A reading of the counters, timed `at`.
    fn read(&self, at: Duration) -> LinkSample;
}

impl StandbyCounters for Connection {
    fn closed(&self) -> bool {
        self.close_reason().is_some()
    }

    fn read(&self, at: Duration) -> LinkSample {
        super::sampler::reading(self, at)
    }
}

/// Measures the standby `epoch` of `cell` from `counters` while it is wanted, until the standby
/// changes or its connection closes.
pub(crate) fn measure(cell: P2pPathCell, counters: impl StandbyCounters, epoch: u64) {
    spawn!(measure_until_changed(cell, counters, epoch));
}

/// The body of [`measure`]: one reading every [`MEASURE_EVERY`], and only while wanted.
pub(crate) async fn measure_until_changed(
    cell: P2pPathCell,
    counters: impl StandbyCounters,
    epoch: u64,
) {
    loop {
        citadel_io::time::sleep(MEASURE_EVERY).await;
        if counters.closed() {
            return;
        }
        if cell
            .standby_slot()
            .observe(epoch, |at| counters.read(at))
            .is_none()
        {
            return;
        }
    }
}

#[cfg(test)]
#[path = "standby_tests.rs"]
mod tests;
