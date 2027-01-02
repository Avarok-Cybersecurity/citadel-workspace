//! The two legs of a route through a TURN relay, each named by what is known to carry it.

use super::build::PeerView;
use super::edges::{peer_classes, relay_cost, route, since, unmeasured, weight};
use super::hop::{edge, Hop};
use super::layout::ME;
use citadel_internal_service_types::{
    Coordinate, EdgePathKind, EdgeTransport, HopSecurity, LinkWeight, NetworkEdge, WeightSource,
};
use citadel_sdk::prelude::TurnTransport;

pub(crate) fn turn_edge(
    relay_at: Coordinate,
    route_id: u32,
    peer: &PeerView,
) -> NetworkEdge<LinkWeight> {
    let hop = Hop {
        transport: near_leg(peer),
        transport_known: true,
        path_kind: EdgePathKind::Turn,
        in_use_by: peer_classes(peer),
        route: route(peer, route_id, 1, 2),
        security: HopSecurity::NoneRelaySeesCiphertext,
        operator_sees_endpoints: true,
        since_ms: since(peer),
        failure: None,
    };
    edge(
        ME,
        relay_at,
        weight(
            &peer.measurement,
            relay_cost(peer.current),
            WeightSource::Measured,
        ),
        hop,
    )
}

/// How this device reaches the relay: as the selected route says. A WebRTC route whose browser
/// does not say is still WebRTC; a QUIC route whose relay the peer allocated goes to that relay's
/// address as plain UDP.
fn near_leg(peer: &PeerView) -> EdgeTransport {
    match peer.relay_transport {
        Some(TurnTransport::Udp) => EdgeTransport::TurnUdp,
        Some(TurnTransport::Tcp) => EdgeTransport::TurnTcp,
        Some(TurnTransport::Tls) => EdgeTransport::TurnsTls,
        None if peer.webrtc => EdgeTransport::WebRtcDataChannel,
        None => EdgeTransport::TurnUdp,
    }
}

/// How the relay reaches the peer, and whether this device can tell: a relay sends UDP to a peer
/// that allocated none of its own. Where the peer did, only the peer knows how it reaches it.
fn far_leg(peer: &PeerView) -> (EdgeTransport, bool) {
    let peer_allocated = peer.relay_transport.is_none() || peer.status.relayed_both;
    match peer.webrtc {
        true => (EdgeTransport::WebRtcDataChannel, true),
        false => (EdgeTransport::TurnUdp, !peer_allocated),
    }
}

pub(crate) fn relay_edge(
    relay_at: Coordinate,
    peer_at: Coordinate,
    route_id: u32,
    peer: &PeerView,
) -> NetworkEdge<LinkWeight> {
    let (transport, transport_known) = far_leg(peer);
    let hop = Hop {
        transport,
        transport_known,
        path_kind: EdgePathKind::Turn,
        in_use_by: peer_classes(peer),
        route: route(peer, route_id, 2, 2),
        security: HopSecurity::NoneRelaySeesCiphertext,
        operator_sees_endpoints: true,
        since_ms: since(peer),
        failure: None,
    };
    edge(relay_at, peer_at, unmeasured(relay_cost(peer.current)), hop)
}
