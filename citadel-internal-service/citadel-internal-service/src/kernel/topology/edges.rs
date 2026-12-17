//! The edges of the graph (`build`): one per hop, shared by every route through it, each with
//! what its operator can learn and what is measured of it. A route's measurement is of the whole
//! route, so it weighs the route's first hop; later hops say only what they cost.

use super::build::PeerView;
use super::layout::ME;
use super::map;
use citadel_internal_service_types::{
    Coordinate, Cost, EdgeMetadata, EdgePathKind, EdgeState, EdgeTransport, HopSecurity,
    LinkWeight, NetworkEdge, OperatorView, RouteHop, UsageClass, WeightSource,
};
use citadel_sdk::prelude::{hop_rank, HopCost, PathMeasurement, RankedPath};
use std::collections::BTreeMap;

/// The client holds no path policy (the server does), so no cost weight is stated to it: the
/// rank it reports weighs quality alone, and says so in `Cost::policy_cost_weight`.
pub(crate) const UNSTATED_COST_WEIGHT: u32 = 0;

/// Every edge, by its ends; a second route through one hop joins the first's edge.
#[derive(Default)]
pub(crate) struct Edges(BTreeMap<(Coordinate, Coordinate), NetworkEdge<LinkWeight>>);

impl Edges {
    pub(crate) fn add(&mut self, edge: NetworkEdge<LinkWeight>) {
        match self.0.get_mut(&(edge.from_point, edge.to_point)) {
            None => {
                self.0.insert((edge.from_point, edge.to_point), edge);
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

fn unmeasured(cost: HopCost) -> LinkWeight {
    weight(&PathMeasurement::NONE, cost, WeightSource::Derived)
}

struct Hop {
    transport: EdgeTransport,
    path_kind: EdgePathKind,
    in_use_by: Vec<UsageClass>,
    route: Option<RouteHop>,
    security: HopSecurity,
    operator_sees_endpoints: bool,
    since_ms: u64,
    failure: Option<String>,
}

fn edge(from: Coordinate, to: Coordinate, weight: LinkWeight, hop: Hop) -> NetworkEdge<LinkWeight> {
    NetworkEdge {
        from_point: from,
        to_point: to,
        weight,
        edge_attributes: EdgeMetadata {
            transport: hop.transport,
            path_kind: hop.path_kind,
            state: EdgeState::Active,
            in_use_by: hop.in_use_by,
            routes: hop.route.into_iter().collect(),
            e2e_encrypted: true,
            hop_security: hop.security,
            hop_operator_learns: OperatorView {
                endpoint_ips: hop.operator_sees_endpoints,
                payload_readable: false,
            },
            since_ms: hop.since_ms,
            failure: hop.failure,
            bytes: None,
        },
    }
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
    let hop = Hop {
        transport: EdgeTransport::QuicHolePunchedUdp,
        path_kind: EdgePathKind::Direct,
        in_use_by: peer_classes(peer),
        route: route(peer, route_id, 0, 1),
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

fn relay_cost(peer: &PeerView) -> HopCost {
    match peer.current {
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
        route: route(peer, route_id, 0, 2),
        security: HopSecurity::NoneRelaySeesCiphertext,
        operator_sees_endpoints: true,
        since_ms: since(peer),
        failure: None,
    };
    edge(
        ME,
        relay_at,
        weight(&peer.measurement, relay_cost(peer), WeightSource::Measured),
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
        route: route(peer, route_id, 1, 2),
        security: HopSecurity::NoneRelaySeesCiphertext,
        operator_sees_endpoints: true,
        since_ms: since(peer),
        failure: None,
    };
    edge(relay_at, peer_at, unmeasured(relay_cost(peer)), hop)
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
        route: route(peer, route_id, 1, 2),
        security: HopSecurity::CitadelC2sSession,
        operator_sees_endpoints: true,
        since_ms: 0,
        failure: peer.failure.clone(),
    };
    edge(server_at, peer_at, unmeasured(HopCost::ServerMetered), hop)
}
