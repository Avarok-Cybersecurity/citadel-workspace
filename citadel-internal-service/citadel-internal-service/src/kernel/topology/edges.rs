//! The edges of the graph (`build`): one per hop, shared by every route through it, each with
//! what its operator can learn and what is measured of it. A route's measurement is of the whole
//! route, so it weighs the route's first hop; later hops say only what they cost.

use super::build::PeerView;
use super::hop::{edge, Hop};
use super::layout::ME;
use super::map;
use citadel_internal_service_types::{
    Coordinate, Cost, EdgePathKind, EdgeState, EdgeTransport, HopSecurity, LinkWeight, NetworkEdge,
    RouteHop, UsageClass, WeightSource,
};
use citadel_sdk::prelude::{hop_rank, HopCost, PathMeasurement, RankedPath};
use std::collections::BTreeMap;

/// The client holds no path policy (the server does), so no cost weight is stated to it: the
/// rank it reports weighs quality alone, and says so in `Cost::policy_cost_weight`.
pub(crate) const UNSTATED_COST_WEIGHT: u32 = 0;

/// Every edge, by its ends; a second route through one hop joins the first's edge. A WebTransport
/// edge to a relay is a different path from the relay's TURN edge between the same two nodes, so
/// it is kept beside it, never merged into it (web_transport.rs).
#[derive(Default)]
pub(crate) struct Edges(BTreeMap<(Coordinate, Coordinate, bool), NetworkEdge<LinkWeight>>);

fn key(edge: &NetworkEdge<LinkWeight>) -> (Coordinate, Coordinate, bool) {
    let web_transport = edge.edge_attributes.transport == EdgeTransport::WebTransport;
    (edge.from_point, edge.to_point, web_transport)
}

impl Edges {
    pub(crate) fn add(&mut self, edge: NetworkEdge<LinkWeight>) {
        match self.0.get_mut(&key(&edge)) {
            None => {
                self.0.insert(key(&edge), edge);
            }
            Some(held) => {
                let attrs = &mut held.edge_attributes;
                attrs.routes.extend(edge.edge_attributes.routes);
                for class in edge.edge_attributes.in_use_by {
                    if !attrs.in_use_by.contains(&class) {
                        attrs.in_use_by.push(class);
                    }
                }
                if edge.weight.samples > held.weight.samples {
                    held.weight = edge.weight;
                }
            }
        }
    }

    /// The WebSocket edge `from` → `to` no longer carries anything: it becomes a standby path,
    /// and what it carried is returned for the path that does.
    pub(crate) fn stand_by(&mut self, from: Coordinate, to: Coordinate) -> Vec<UsageClass> {
        let Some(held) = self.0.get_mut(&(from, to, false)) else {
            return vec![];
        };
        held.edge_attributes.state = EdgeState::Standby;
        std::mem::take(&mut held.edge_attributes.in_use_by)
    }

    pub(crate) fn from(&self, point: Coordinate) -> Vec<NetworkEdge<LinkWeight>> {
        self.0
            .values()
            .filter(|e| e.from_point == point)
            .cloned()
            .collect()
    }
}

fn weight(m: &PathMeasurement, cost: HopCost, source: WeightSource) -> LinkWeight {
    let ms = |d: std::time::Duration| (d.as_secs_f64() * 1_000.0) as f32;
    LinkWeight {
        rtt_ms: m.rtt.map(ms),
        jitter_ms: m.jitter.map(ms),
        loss_pct: m.loss_pct.map(|p| p as f32),
        throughput_kbps: m.throughput_kbps,
        cost: Cost {
            class: map::cost_class(cost),
            policy_cost_weight: UNSTATED_COST_WEIGHT,
        },
        samples: m.samples,
        age_ms: m
            .age
            .map_or(0, |a| u32::try_from(a.as_millis()).unwrap_or(u32::MAX)),
        source,
        rank: hop_rank(m, cost, UNSTATED_COST_WEIGHT),
    }
}

pub(super) fn unmeasured(cost: HopCost) -> LinkWeight {
    weight(&PathMeasurement::NONE, cost, WeightSource::Derived)
}

/// What a peer route carries: messages always, a call's media while one holds the route. Files
/// ride the server relay whatever the route (they are C2S transfers).
fn peer_classes(peer: &PeerView) -> Vec<UsageClass> {
    let mut classes = vec![UsageClass::P2pControl, UsageClass::Msg];
    if peer.in_call && peer.current != RankedPath::ServerRelay {
        classes.push(UsageClass::Media);
    }
    classes
}

/// `hop` counts from 1, as `RouteHop` says.
fn route(peer: &PeerView, route_id: u32, hop: u8, hops: u8) -> Option<RouteHop> {
    Some(RouteHop {
        route_id,
        peer_cid: peer.peer_cid,
        hop,
        hops,
    })
}

fn since(peer: &PeerView) -> u64 {
    u64::try_from(peer.measurement.measured_for.as_millis()).unwrap_or(u64::MAX)
}

pub(crate) fn c2s_edge(
    server: Coordinate,
    transport: EdgeTransport,
    files: bool,
    messages: bool,
) -> NetworkEdge<LinkWeight> {
    let mut in_use_by = vec![UsageClass::C2s];
    in_use_by.extend(files.then_some(UsageClass::File));
    in_use_by.extend(messages.then_some(UsageClass::Msg));
    let hop = Hop {
        transport,
        path_kind: EdgePathKind::C2s,
        in_use_by,
        route: None,
        security: HopSecurity::CitadelC2sSession,
        operator_sees_endpoints: true,
        since_ms: 0,
        failure: None,
    };
    edge(ME, server, unmeasured(HopCost::ServerMetered), hop)
}

pub(crate) fn direct_edge(
    peer_at: Coordinate,
    route_id: u32,
    peer: &PeerView,
) -> NetworkEdge<LinkWeight> {
    // What the route is, as the SDK attached it: a browser's direct route is a WebRTC data
    // channel. Found live: one was labelled "UDP (hole-punched)".
    let transport = if peer.webrtc {
        EdgeTransport::WebRtcDataChannel
    } else {
        EdgeTransport::QuicHolePunchedUdp
    };
    let hop = Hop {
        transport,
        path_kind: EdgePathKind::Direct,
        in_use_by: peer_classes(peer),
        route: route(peer, route_id, 1, 1),
        security: HopSecurity::CitadelP2pQuic,
        operator_sees_endpoints: false,
        since_ms: since(peer),
        failure: None,
    };
    edge(
        ME,
        peer_at,
        weight(&peer.measurement, HopCost::Free, WeightSource::Measured),
        hop,
    )
}

pub(super) fn relay_cost(class: RankedPath) -> HopCost {
    match class {
        RankedPath::OwnedRelay => HopCost::Operated,
        _ => HopCost::ThirdPartyMetered,
    }
}

pub(crate) fn turn_edge(
    relay_at: Coordinate,
    route_id: u32,
    peer: &PeerView,
) -> NetworkEdge<LinkWeight> {
    let hop = Hop {
        transport: EdgeTransport::TurnUdp,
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

pub(crate) fn relay_edge(
    relay_at: Coordinate,
    peer_at: Coordinate,
    route_id: u32,
    peer: &PeerView,
) -> NetworkEdge<LinkWeight> {
    let hop = Hop {
        transport: EdgeTransport::TurnUdp,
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

pub(crate) fn server_relay_edge(
    server_at: Coordinate,
    peer_at: Coordinate,
    route_id: u32,
    peer: &PeerView,
) -> NetworkEdge<LinkWeight> {
    let hop = Hop {
        transport: EdgeTransport::ServerRelay,
        path_kind: EdgePathKind::ServerRelay,
        in_use_by: vec![UsageClass::P2pControl, UsageClass::Msg, UsageClass::File],
        route: route(peer, route_id, 2, 2),
        security: HopSecurity::CitadelC2sSession,
        operator_sees_endpoints: true,
        since_ms: 0,
        failure: peer.failure.clone(),
    };
    edge(server_at, peer_at, unmeasured(HopCost::ServerMetered), hop)
}
