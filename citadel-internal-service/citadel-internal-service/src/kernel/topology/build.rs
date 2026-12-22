//! This node's view of the network as a graph (P2), from what the agent holds: the session, its
//! workspace server, and each peer connection's path cell. Pure: the shell (`emit`) reads the
//! cells and the clock. No address, port or hostname reaches any field but a relay's own
//! `relay_address`, read from the entry that listed it.

use super::edges::{c2s_edge, direct_edge, relay_edge, server_relay_edge, turn_edge, Edges};
use super::layout::{label_identity, Layout, ME};
use super::nodes::{infrastructure, metadata, peer_node, relay_node};
use super::policy::Policy;
use citadel_internal_service_types::{
    Coordinate, EdgeTransport, LinkWeight, LiveNetworkTopology, NetworkTopologicalNode, NodeKind,
    NodeOperator, NodePlatform, RelayReport, RouteHop, TOPOLOGY_SCHEMA_VERSION,
};
use citadel_sdk::prelude::{NatClass, P2pPathStatus, PathMeasurement, RankedPath};
use std::collections::BTreeMap;

/// The most peers one snapshot carries; the rest are counted in `omitted_peers`.
pub(crate) const MAX_PEERS: usize = 64;
/// The server node's identity in the layout. A peer sharing it only shares a starting angle: the
/// layout never gives two nodes one coordinate.
const SERVER_IDENTITY: u64 = u64::MAX;

pub(crate) struct Snapshot {
    /// The policy the session's selection follows, once a connection has one.
    pub(crate) policy: Option<Policy>,
    pub(crate) seq: u64,
    pub(crate) timestamp_ms: i64,
    pub(crate) me: MeView,
    pub(crate) server: ServerView,
    pub(crate) peers: Vec<PeerView>,
    /// The relays this end was granted (`standby::granted`); those no route rides are drawn idle.
    pub(crate) standby: Vec<super::standby::StandbyRelay>,
}

pub(crate) struct MeView {
    pub(crate) cid: u64,
    pub(crate) username: String,
    pub(crate) platform: Option<NodePlatform>,
    /// This end's NAT, as the latest attempt on any of its connections measured it.
    pub(crate) nat: Option<NatClass>,
}

pub(crate) struct ServerView {
    pub(crate) transport: EdgeTransport,
    /// The WebTransport edge its server offered and how its measurement went (web_transport.rs).
    pub(crate) web_transport: Option<crate::kernel::web_transport::StandbyView>,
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
    /// Which list named `relay` (topology/origin.rs); `None` when neither did.
    pub(crate) relay_origin: Option<super::origin::RelayOrigin>,
    /// Where that list says `relay` is; unknown when no list named it.
    pub(crate) relay_place: super::origin::RelayPlace,
    pub(crate) nat: Option<NatClass>,
    pub(crate) failure: Option<String>,
    pub(crate) in_call: bool,
    /// The direct route is a WebRTC data channel (a browser's), not hole-punched QUIC.
    pub(crate) webrtc: bool,
}

/// Where a peer's route runs: the peer's node and the nodes between.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct RouteNodes {
    pub(crate) peer: Coordinate,
    pub(crate) hops: Vec<Coordinate>,
}

impl RouteNodes {
    /// The route's nodes as a selection names them (`PathSelection::hops`): this device, the
    /// nodes between, the peer.
    pub(crate) fn walk(&self) -> Vec<Coordinate> {
        let mut walk = Vec::with_capacity(self.hops.len() + 2);
        walk.push(ME);
        walk.extend(&self.hops);
        walk.push(self.peer);
        walk
    }
}

pub(crate) struct Built {
    pub(crate) topology: LiveNetworkTopology<LinkWeight>,
    pub(crate) routes: BTreeMap<u64, RouteNodes>,
}

pub(crate) fn build(snapshot: Snapshot) -> Built {
    let Snapshot {
        policy,
        seq,
        timestamp_ms,
        me,
        server,
        mut peers,
        standby,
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
                    nodes.push(relay_node(
                        at,
                        peer.relay.as_ref(),
                        peer.relay_origin,
                        &peer.relay_place,
                        peer.current,
                    ));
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
                    hop: 1,
                    hops: 2,
                };
                first.edge_attributes.routes.push(hop);
                edges.add(first);
                edges.add(server_relay_edge(server_at, peer_at, route_id, peer));
                vec![server_at]
            }
        };
        nodes.push(peer_node(peer_at, peer, policy.as_ref()));
        routes.insert(
            peer.peer_cid,
            RouteNodes {
                peer: peer_at,
                hops,
            },
        );
    }
    for idle in standby {
        let identity = label_identity(&idle.relay.label);
        if relays.contains_key(&identity) {
            continue;
        }
        let at = layout.place(identity, 1);
        relays.insert(identity, at);
        let report = crate::kernel::requests::peer::turn::relay_report(idle.relay);
        nodes.push(relay_node(
            at,
            Some(&report),
            idle.origin,
            &idle.place,
            idle.class,
        ));
        edges.add(super::standby::standby_edge(at, idle.class));
    }
    if let Some(view) = &server.web_transport {
        super::web_transport::add(
            view,
            server_at,
            &mut layout,
            &mut nodes,
            &mut relays,
            &mut edges,
        );
    }
    let mut my_node = NetworkTopologicalNode {
        point: ME,
        inbound_edges: vec![],
        outbound_edges: vec![],
        metadata: metadata(
            NodeKind::Me,
            me.username,
            Some(me.cid),
            me.platform,
            me.nat.map(super::map::nat),
        ),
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
        policy: policy.as_ref().map(super::policy::report),
    };
    Built { topology, routes }
}

#[cfg(test)]
#[path = "build_fixtures.rs"]
mod fixtures;
#[cfg(test)]
#[path = "route_contract_tests.rs"]
mod route_contract_tests;
#[cfg(test)]
#[path = "standby_tests.rs"]
mod standby_tests;
#[cfg(test)]
#[path = "build_tests.rs"]
mod tests;
#[cfg(test)]
#[path = "web_transport_tests.rs"]
mod web_transport_tests;
