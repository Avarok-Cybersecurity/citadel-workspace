//! The WebTransport edge a session's server offered (kernel/web_transport), drawn on its relay:
//! the relay's node gains the capability and its state, and the path through it is drawn beside
//! the live connection: this device to the relay over WebTransport (measured), the relay to the
//! workspace server over the edge's own WebSocket. Only the relay's names reach the view.

use super::edges::{Edges, UNSTATED_COST_WEIGHT};
use super::hop::{edge, Hop};
use super::layout::{label_identity, Layout, ME};
use super::nodes::{metadata, node};
use crate::kernel::web_transport::StandbyView;
use citadel_internal_service_types::{
    Coordinate, Cost, CostClass, EdgePathKind, EdgeState, EdgeTransport, HopSecurity, LinkWeight,
    NetworkTopologicalNode, NodeKind, NodeOperator, NodePlatform, UsageClass,
    WebTransportCapability, WebTransportState, WeightSource,
};
use std::collections::BTreeMap;

pub(super) fn add(
    view: &StandbyView,
    server_at: Coordinate,
    layout: &mut Layout,
    nodes: &mut Vec<NetworkTopologicalNode<LinkWeight>>,
    relays: &mut BTreeMap<u64, Coordinate>,
    edges: &mut Edges,
) {
    let route = &view.route;
    let identity = label_identity(&route.label);
    let held = nodes.iter().position(|n| {
        n.metadata.relay_address.as_deref() == Some(route.relay_host.as_str())
            || relays.get(&identity) == Some(&n.point)
    });
    let index = held.unwrap_or_else(|| {
        let at = layout.place(identity, 1);
        relays.insert(identity, at);
        let mut meta = metadata(NodeKind::TurnRelay, route.label.clone(), None, None, None);
        meta.region = Some(route.region.clone());
        meta.country = Some(route.country.clone());
        meta.operator = Some(NodeOperator::Avarok);
        meta.platform = Some(NodePlatform::RelayTurn);
        meta.relay_address = Some(route.relay_host.clone());
        nodes.push(node(at, meta));
        nodes.len() - 1
    });
    let relay = &mut nodes[index];
    relay.metadata.web_transport = Some(WebTransportCapability { state: view.state });
    let relay_at = relay.point;
    let state = edge_state(view.state);
    // The live session rides it only once v3 has moved it there; then everything the WebSocket
    // carried rides it, and the WebSocket waits as the standby path.
    let carries: Vec<UsageClass> = match view.state {
        WebTransportState::Active => edges.stand_by(ME, server_at),
        _ => vec![],
    };
    let mut to_relay = edge(
        ME,
        relay_at,
        weight(view),
        Hop {
            transport: EdgeTransport::WebTransport,
            transport_known: true,
            path_kind: EdgePathKind::C2s,
            in_use_by: carries.clone(),
            route: None,
            security: HopSecurity::CitadelC2sSession,
            operator_sees_endpoints: true,
            since_ms: 0,
            failure: view.failure.clone(),
        },
    );
    to_relay.edge_attributes.state = state;
    edges.add(to_relay);
    let mut to_server = edge(
        relay_at,
        server_at,
        unmeasured(),
        Hop {
            transport: EdgeTransport::C2sWebSocket,
            transport_known: true,
            path_kind: EdgePathKind::C2s,
            in_use_by: carries,
            route: None,
            security: HopSecurity::CitadelC2sSession,
            operator_sees_endpoints: true,
            since_ms: 0,
            failure: None,
        },
    );
    to_server.edge_attributes.state = if state == EdgeState::Failed {
        EdgeState::Candidate
    } else {
        state
    };
    edges.add(to_server);
}

fn edge_state(state: WebTransportState) -> EdgeState {
    match state {
        WebTransportState::Probing => EdgeState::Candidate,
        WebTransportState::Standby => EdgeState::Standby,
        WebTransportState::Unreachable => EdgeState::Failed,
        WebTransportState::Active => EdgeState::Active,
    }
}

fn cost() -> Cost {
    Cost {
        class: CostClass::Operated,
        policy_cost_weight: UNSTATED_COST_WEIGHT,
    }
}

fn unmeasured() -> LinkWeight {
    LinkWeight {
        rtt_ms: None,
        jitter_ms: None,
        loss_pct: None,
        throughput_kbps: None,
        cost: cost(),
        samples: 0,
        age_ms: 0,
        source: WeightSource::Derived,
        rank: None,
    }
}

/// The measurement's figures: the median echo round trip and the datagram loss.
fn weight(view: &StandbyView) -> LinkWeight {
    let Some(m) = &view.measured else {
        return unmeasured();
    };
    LinkWeight {
        rtt_ms: Some(m.rtt_ms as f32),
        loss_pct: m.loss_pct,
        samples: m.samples,
        source: WeightSource::Measured,
        ..unmeasured()
    }
}
