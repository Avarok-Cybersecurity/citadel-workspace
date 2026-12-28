//! The relays this end was granted that no route of its rides now. They are drawn as standby, so
//! the view shows every relay a path could take, not only one in use: a session on a direct path
//! otherwise showed no relay at all.

use super::edges::{relay_cost, unmeasured};
use super::hop::{edge, Hop};
use super::layout::ME;
use super::origin::{located, origin_of, Listed, RelayOrigin, RelayPlace};
use citadel_internal_service_types::{
    Coordinate, EdgePathKind, EdgeState, EdgeTransport, HopSecurity, LinkWeight, NetworkEdge,
};
use citadel_sdk::prelude::{RankedPath, TurnRelayIdentity};

/// One granted relay, with who granted it and where its list says it is.
pub(crate) struct StandbyRelay {
    pub(crate) relay: TurnRelayIdentity,
    pub(crate) class: RankedPath,
    pub(crate) origin: Option<RelayOrigin>,
    pub(crate) place: RelayPlace,
}

/// Each relay the two lists name, once, Citadel's first; attributed and placed as a route's relay
/// is (`origin_of`, `located`, then `place`: the shell's resolved addresses).
pub(crate) fn granted(
    citadel: &[Listed],
    workspace: &[Listed],
    place: &dyn Fn(RelayPlace) -> RelayPlace,
) -> Vec<StandbyRelay> {
    let mut out: Vec<StandbyRelay> = Vec::new();
    for listed in citadel.iter().chain(workspace) {
        if out.iter().any(|s| s.relay == listed.relay) {
            continue;
        }
        out.push(StandbyRelay {
            relay: listed.relay.clone(),
            class: listed.class,
            origin: origin_of(&listed.relay, citadel, workspace),
            place: place(located(Some(&listed.relay), citadel, workspace)),
        });
    }
    out
}

/// The hop from this device to a relay it may route through: reachable, carrying nothing, and
/// unmeasured until a route rides it.
pub(super) fn standby_edge(relay_at: Coordinate, class: RankedPath) -> NetworkEdge<LinkWeight> {
    let hop = Hop {
        transport: EdgeTransport::TurnUdp,
        transport_known: false,
        path_kind: EdgePathKind::Turn,
        in_use_by: vec![],
        route: None,
        security: HopSecurity::NoneRelaySeesCiphertext,
        operator_sees_endpoints: true,
        since_ms: 0,
        failure: None,
    };
    let mut standby = edge(ME, relay_at, unmeasured(relay_cost(class)), hop);
    standby.edge_attributes.state = EdgeState::Standby;
    standby
}
