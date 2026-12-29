//! The graph's nodes (`build`): this device, infrastructure, relays and peers, with what is
//! known of each. Only a relay names an address: its own, as the entry that listed it gives it,
//! and what the agent resolved that to.

use super::build::PeerView;
use super::map;
use super::policy::Policy;
use citadel_internal_service_types::{
    Coordinate, LinkWeight, NatBehaviour, NetworkTopologicalNode, NodeKind, NodeMetadata,
    NodeNatClass, NodeOperator, NodePlatform, NodePresence, PeerPathSummary, RelayReport,
};
use citadel_sdk::prelude::RankedPath;

pub(super) fn metadata(
    kind: NodeKind,
    label: String,
    cid: Option<u64>,
    platform: Option<NodePlatform>,
    nat: Option<NodeNatClass>,
) -> NodeMetadata {
    NodeMetadata {
        kind,
        label,
        cid,
        platform,
        nat_behaviour: NatBehaviour::of(nat.as_ref()),
        nat,
        region: None,
        operator: None,
        presence: NodePresence::Online,
        peer_path: None,
        country: None,
        relay_address: None,
        relay_ips: None,
        web_transport: None,
    }
}

pub(super) fn node(
    point: Coordinate,
    metadata: NodeMetadata,
) -> NetworkTopologicalNode<LinkWeight> {
    NetworkTopologicalNode {
        point,
        inbound_edges: vec![],
        outbound_edges: vec![],
        metadata,
    }
}

pub(super) fn infrastructure(
    point: Coordinate,
    kind: NodeKind,
    label: &str,
    region: Option<String>,
    operator: NodeOperator,
) -> NetworkTopologicalNode<LinkWeight> {
    let mut meta = metadata(kind, label.to_owned(), None, None, None);
    meta.region = region;
    meta.operator = Some(operator);
    node(point, meta)
}

/// A relay this device cannot name: the peer allocated on it, or the browser does not say which it
/// is. Whose it is, is as unknown as its name.
pub(crate) const UNNAMED_RELAY: &str = "A relay";

pub(super) fn relay_node(
    at: Coordinate,
    relay: Option<&RelayReport>,
    origin: Option<super::origin::RelayOrigin>,
    place: &super::origin::RelayPlace,
    class: RankedPath,
) -> NetworkTopologicalNode<LinkWeight> {
    let (label, region) = match relay {
        Some(r) => (r.label.as_str(), r.region.clone()),
        None => (UNNAMED_RELAY, None),
    };
    let mut meta = metadata(NodeKind::TurnRelay, label.to_owned(), None, None, None);
    meta.region = region;
    // By the list that named it, never by its priority (topology/origin.rs).
    meta.operator = super::origin::operator(relay.and(origin), class);
    meta.platform = Some(NodePlatform::RelayTurn);
    meta.country = place.country.clone();
    meta.relay_address = place.address.clone();
    meta.relay_ips = place.ips.clone();
    node(at, meta)
}

pub(super) fn peer_node(
    at: Coordinate,
    peer: &PeerView,
    policy: Option<&Policy>,
) -> NetworkTopologicalNode<LinkWeight> {
    let mut meta = metadata(
        NodeKind::Peer,
        peer.label.clone(),
        Some(peer.peer_cid),
        None,
        peer.nat.map(map::nat),
    );
    meta.peer_path = Some(PeerPathSummary {
        current: map::category(peer.current),
        upgrading: peer.status.upgrading,
        relayed_both: peer.status.relayed_both,
        measured: super::edges::whole_route(peer),
        breaches: policy.map_or_else(Vec::new, |p| super::policy::breaches(&peer.measurement, p)),
    });
    node(at, meta)
}
