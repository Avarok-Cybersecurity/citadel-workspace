//! One hop of the graph as an edge: what carries it, what protects it, and what its operator can
//! learn. Shared by the routes' edges (`edges`) and the idle relays' (`standby`).

use citadel_internal_service_types::{
    Coordinate, EdgeMetadata, EdgePathKind, EdgeState, EdgeTransport, HopSecurity, LinkWeight,
    NetworkEdge, OperatorView, RouteHop, UsageClass,
};

pub(super) struct Hop {
    pub(super) transport: EdgeTransport,
    pub(super) transport_known: bool,
    pub(super) path_kind: EdgePathKind,
    pub(super) in_use_by: Vec<UsageClass>,
    pub(super) route: Option<RouteHop>,
    pub(super) security: HopSecurity,
    pub(super) operator_sees_endpoints: bool,
    pub(super) since_ms: u64,
    pub(super) failure: Option<String>,
}

pub(super) fn edge(
    from: Coordinate,
    to: Coordinate,
    weight: LinkWeight,
    hop: Hop,
) -> NetworkEdge<LinkWeight> {
    NetworkEdge {
        from_point: from,
        to_point: to,
        weight,
        edge_attributes: EdgeMetadata {
            transport: hop.transport,
            transport_known: Some(hop.transport_known),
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
