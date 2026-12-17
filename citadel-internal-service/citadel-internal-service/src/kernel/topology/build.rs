//! This node's view of the network as a graph (P2), from what the agent holds: the session, its
//! workspace server, and each peer connection's path cell. Pure: the shell (`emit`) reads the
//! cells and the clock. No address, port or hostname reaches any field.

use super::edges::{c2s_edge, direct_edge, relay_edge, server_relay_edge, turn_edge, Edges};
use super::layout::{label_identity, Layout, ME};
use super::map;
use citadel_internal_service_types::{
    Coordinate, EdgeTransport, LinkWeight, LiveNetworkTopology, NatBehaviour,
    NetworkTopologicalNode, NodeKind, NodeMetadata, NodeNatClass, NodeOperator, NodePlatform,
    NodePresence, PeerPathSummary, RelayReport, RouteHop, TOPOLOGY_SCHEMA_VERSION,
};
use citadel_sdk::prelude::{NatClass, P2pPathStatus, PathMeasurement, RankedPath};
use std::collections::BTreeMap;

/// The most peers one snapshot carries; the rest are counted in `omitted_peers`.
pub(crate) const MAX_PEERS: usize = 64;
/// The server node's identity in the layout. A peer sharing it only shares a starting angle: the
/// layout never gives two nodes one coordinate.
const SERVER_IDENTITY: u64 = u64::MAX;

pub(crate) struct Snapshot {
    pub(crate) seq: u64,
    pub(crate) timestamp_ms: i64,
    pub(crate) me: MeView,
    pub(crate) server: ServerView,
    pub(crate) peers: Vec<PeerView>,
}

pub(crate) struct MeView {
    pub(crate) cid: u64,
    pub(crate) username: String,
    pub(crate) platform: Option<NodePlatform>,
}

pub(crate) struct ServerView {
    pub(crate) transport: EdgeTransport,
}

#[derive(Clone)]
pub(crate) struct PeerView {
    pub(crate) peer_cid: u64,
    pub(crate) label: String,
    pub(crate) status: P2pPathStatus,
    pub(crate) current: RankedPath,
    pub(crate) measurement: PathMeasurement,
    /// The relay carrying a TURN route, when this end allocated it and it was named.
    pub(crate) relay: Option<RelayReport>,
    pub(crate) nat: Option<NatClass>,
    pub(crate) failure: Option<String>,
    pub(crate) in_call: bool,
}

/// Where a peer's route runs: the peer's node and the nodes between.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct RouteNodes {
    pub(crate) peer: Coordinate,
    pub(crate) hops: Vec<Coordinate>,
}

pub(crate) struct Built {
    pub(crate) topology: LiveNetworkTopology<LinkWeight>,
    pub(crate) routes: BTreeMap<u64, RouteNodes>,
}

pub(crate) fn build(snapshot: Snapshot) -> Built {
    let Snapshot {
        seq,
        timestamp_ms,
        me,
        server,
        mut peers,
    } = snapshot;
    peers.sort_by_key(|p| p.peer_cid);
    let omitted_peers = u32::try_from(peers.len().saturating_sub(MAX_PEERS)).unwrap_or(u32::MAX);
    peers.truncate(MAX_PEERS);
    let mut layout = Layout::new(me.cid);
    let server_at = layout.place(SERVER_IDENTITY, 1);
    let mut edges = Edges::default();
    let mut nodes = vec![infrastructure(
        server_at,
        NodeKind::WorkspaceServer,
        "Workspace server",
        None,
        NodeOperator::WorkspaceHost,
    )];
    let mut relays: BTreeMap<u64, Coordinate> = BTreeMap::new();
    let mut routes = BTreeMap::new();
    let files_on_server = !peers.is_empty();
    let messages_on_server = peers.iter().any(|p| p.current == RankedPath::ServerRelay);
    edges.add(c2s_edge(
        server_at,
        server.transport,
        files_on_server,
        messages_on_server,
    ));
    for (index, peer) in peers.iter().enumerate() {
        let route_id = u32::try_from(index).unwrap_or(u32::MAX);
        let depth = if peer.current == RankedPath::Direct {
            1
        } else {
            2
        };
        let peer_at = layout.place(peer.peer_cid, depth);
        let hops = match peer.current {
            RankedPath::Direct | RankedPath::Volunteer => {
                edges.add(direct_edge(peer_at, route_id, peer));
                vec![]
            }
            RankedPath::OwnedRelay | RankedPath::CloudflareTurn => {
                let identity = peer
                    .relay
                    .as_ref()
                    .map_or(!peer.peer_cid, |r| label_identity(&r.label));
                let relay_at = *relays.entry(identity).or_insert_with(|| {
                    let at = layout.place(identity, 1);
                    nodes.push(relay_node(at, peer.relay.as_ref(), peer.current));
                    at
                });
                edges.add(turn_edge(relay_at, route_id, peer));
                edges.add(relay_edge(relay_at, peer_at, route_id, peer));
                vec![relay_at]
            }
            RankedPath::ServerRelay => {
                let mut first = c2s_edge(server_at, server.transport, true, true);
                let hop = RouteHop {
                    route_id,
                    peer_cid: peer.peer_cid,
                    hop: 0,
                    hops: 2,
                };
                first.edge_attributes.routes.push(hop);
                edges.add(first);
                edges.add(server_relay_edge(server_at, peer_at, route_id, peer));
                vec![server_at]
            }
        };
        nodes.push(peer_node(peer_at, peer));
        routes.insert(
            peer.peer_cid,
            RouteNodes {
                peer: peer_at,
                hops,
            },
        );
    }
    let mut my_node = NetworkTopologicalNode {
        point: ME,
        inbound_edges: vec![],
        outbound_edges: vec![],
        metadata: metadata(NodeKind::Me, me.username, Some(me.cid), me.platform, None),
    };
    my_node.outbound_edges = edges.from(ME);
    for node in &mut nodes {
        node.outbound_edges = edges.from(node.point);
    }
    let topology = LiveNetworkTopology {
        schema_version: TOPOLOGY_SCHEMA_VERSION,
        seq,
        my_node,
        nodes,
        timestamp: timestamp_ms,
        omitted_peers,
    };
    Built { topology, routes }
}

fn metadata(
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
    }
}

fn node(point: Coordinate, metadata: NodeMetadata) -> NetworkTopologicalNode<LinkWeight> {
    NetworkTopologicalNode {
        point,
        inbound_edges: vec![],
        outbound_edges: vec![],
        metadata,
    }
}

fn infrastructure(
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

fn relay_node(
    at: Coordinate,
    relay: Option<&RelayReport>,
    class: RankedPath,
) -> NetworkTopologicalNode<LinkWeight> {
    let operator = match class {
        RankedPath::OwnedRelay => NodeOperator::Avarok,
        _ => NodeOperator::ThirdParty,
    };
    let (label, region) = match relay {
        Some(r) => (r.label.as_str(), r.region.clone()),
        None => ("The peer's relay", None),
    };
    let mut relay = infrastructure(at, NodeKind::TurnRelay, label, region, operator);
    relay.metadata.platform = Some(NodePlatform::RelayTurn);
    relay
}

fn peer_node(at: Coordinate, peer: &PeerView) -> NetworkTopologicalNode<LinkWeight> {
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
    });
    node(at, meta)
}

#[cfg(test)]
#[path = "build_tests.rs"]
mod tests;
