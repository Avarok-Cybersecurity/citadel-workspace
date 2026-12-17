//! The graph a session's peers make: one node per peer and relay, one edge per hop shared by the
//! routes through it, and nothing that names an address.

use super::*;
use citadel_internal_service_types::{CostClass, EdgePathKind, UsageClass, WeightSource};
use citadel_sdk::prelude::{PathRanking, PathSwitchConfig};
use std::time::Duration;

fn status(path: citadel_sdk::prelude::P2pPath) -> P2pPathStatus {
    P2pPathStatus {
        path,
        relayed_both: false,
        upgrading: false,
        closed: false,
    }
}

fn peer(peer_cid: u64, current: RankedPath, relay: Option<&str>) -> PeerView {
    use citadel_sdk::prelude::P2pPath;
    let path = match current {
        RankedPath::Direct | RankedPath::Volunteer => P2pPath::Direct,
        RankedPath::OwnedRelay | RankedPath::CloudflareTurn => P2pPath::Turn,
        RankedPath::ServerRelay => P2pPath::ServerRelay,
    };
    PeerView {
        peer_cid,
        label: format!("user{peer_cid}"),
        status: status(path),
        current,
        measurement: PathMeasurement {
            rtt: Some(Duration::from_millis(30)),
            samples: 5,
            ..PathMeasurement::NONE
        },
        relay: relay.map(|label| RelayReport {
            label: label.into(),
            region: Some("us-east".into()),
        }),
        relay_origin: relay.map(|_| super::super::origin::RelayOrigin::Citadel),
        relay_place: super::super::origin::RelayPlace::UNKNOWN,
        nat: None,
        failure: (current == RankedPath::ServerRelay).then(|| "Timeout".to_string()),
        in_call: false,
    }
}

fn graph(peers: Vec<PeerView>) -> Built {
    build(Snapshot {
        policy: Some((PathRanking::OWNER_DEFAULT, PathSwitchConfig::OWNER_DEFAULT)),
        seq: 1,
        timestamp_ms: 0,
        me: MeView {
            cid: 99,
            username: "me".into(),
            platform: Some(NodePlatform::NativeMacos),
        },
        server: ServerView {
            transport: EdgeTransport::C2sTcp,
        },
        peers,
    })
}

fn all_edges(built: &Built) -> Vec<&citadel_internal_service_types::NetworkEdge<LinkWeight>> {
    let t = &built.topology;
    std::iter::once(&t.my_node)
        .chain(&t.nodes)
        .flat_map(|n| &n.outbound_edges)
        .collect()
}

#[test]
fn a_direct_peer_is_one_measured_free_hop() {
    let built = graph(vec![peer(7, RankedPath::Direct, None)]);
    let route = &built.routes[&7];
    assert!(route.hops.is_empty() && route.peer.z == 1);
    let hop = all_edges(&built)
        .into_iter()
        .find(|e| e.to_point == route.peer)
        .unwrap();
    assert_eq!(
        (hop.from_point, hop.edge_attributes.path_kind),
        (ME, EdgePathKind::Direct)
    );
    assert_eq!(
        (hop.weight.cost.class, hop.weight.source),
        (CostClass::Free, WeightSource::Measured)
    );
    assert_eq!(
        hop.weight.rank,
        Some(30),
        "quality alone: the client is stated no cost weight"
    );
}

#[test]
fn peers_through_one_relay_share_its_node_and_first_hop() {
    let built = graph(vec![
        peer(7, RankedPath::OwnedRelay, Some("nyc-1")),
        peer(8, RankedPath::OwnedRelay, Some("nyc-1")),
    ]);
    let relays: Vec<_> = built
        .topology
        .nodes
        .iter()
        .filter(|n| n.metadata.kind == NodeKind::TurnRelay)
        .collect();
    assert_eq!(relays.len(), 1);
    assert_eq!(relays[0].metadata.operator, Some(NodeOperator::Avarok));
    assert_eq!(built.routes[&7].hops, built.routes[&8].hops);
    let first: Vec<_> = built
        .topology
        .my_node
        .outbound_edges
        .iter()
        .filter(|e| e.to_point == relays[0].point)
        .collect();
    assert_eq!(first.len(), 1);
    assert_eq!(first[0].edge_attributes.routes.len(), 2);
    assert_eq!(first[0].weight.cost.class, CostClass::Operated);
    // Control: a third-party relay of another name is another node, at the metered cost.
    let built = graph(vec![
        peer(7, RankedPath::OwnedRelay, Some("nyc-1")),
        peer(8, RankedPath::CloudflareTurn, Some("cf")),
    ]);
    let relays: Vec<_> = built
        .topology
        .nodes
        .iter()
        .filter(|n| n.metadata.kind == NodeKind::TurnRelay)
        .collect();
    assert_eq!(relays.len(), 2);
    assert!(relays
        .iter()
        .any(|r| r.metadata.operator == Some(NodeOperator::ThirdParty)));
}

#[test]
fn a_relay_the_peer_allocated_is_its_own_unnamed_node() {
    let built = graph(vec![
        peer(7, RankedPath::CloudflareTurn, None),
        peer(8, RankedPath::CloudflareTurn, None),
    ]);
    let relays: Vec<_> = built
        .topology
        .nodes
        .iter()
        .filter(|n| n.metadata.kind == NodeKind::TurnRelay)
        .collect();
    assert_eq!(relays.len(), 2);
    assert!(relays
        .iter()
        .all(|r| r.metadata.label == "The peer's relay"));
}

#[test]
fn a_server_relayed_peer_routes_through_the_server_and_says_why() {
    let built = graph(vec![peer(7, RankedPath::ServerRelay, None)]);
    let server = built.routes[&7].hops[0];
    let c2s = built
        .topology
        .my_node
        .outbound_edges
        .iter()
        .find(|e| e.to_point == server)
        .unwrap();
    assert!(c2s.edge_attributes.in_use_by.contains(&UsageClass::Msg));
    assert_eq!(c2s.edge_attributes.routes.len(), 1);
    let last = all_edges(&built)
        .into_iter()
        .find(|e| e.from_point == server)
        .unwrap();
    assert_eq!(last.edge_attributes.failure.as_deref(), Some("Timeout"));
    // Control: with every peer direct, the server carries no messages and no route.
    let built = graph(vec![peer(7, RankedPath::Direct, None)]);
    let c2s = built
        .topology
        .my_node
        .outbound_edges
        .iter()
        .find(|e| e.edge_attributes.path_kind == EdgePathKind::C2s)
        .unwrap();
    assert!(!c2s.edge_attributes.in_use_by.contains(&UsageClass::Msg));
    assert!(c2s.edge_attributes.routes.is_empty());
}

#[test]
fn peers_past_the_cap_are_counted_not_drawn() {
    let peers = (0..MAX_PEERS as u64 + 3)
        .map(|id| peer(id, RankedPath::Direct, None))
        .collect();
    let built = graph(peers);
    assert_eq!(built.topology.omitted_peers, 3);
    assert_eq!(built.routes.len(), MAX_PEERS);
}

#[test]
fn the_graph_names_no_address() {
    fn keys(v: &serde_json::Value, out: &mut Vec<String>) {
        match v {
            serde_json::Value::Object(map) => map.iter().for_each(|(k, v)| {
                out.push(k.clone());
                keys(v, out)
            }),
            serde_json::Value::Array(items) => items.iter().for_each(|v| keys(v, out)),
            _ => {}
        }
    }
    let banned = [
        "ip", "addr", "address", "port", "host", "hostname", "socket", "url",
    ];
    let value =
        serde_json::to_value(&graph(vec![peer(7, RankedPath::OwnedRelay, Some("nyc-1"))]).topology)
            .unwrap();
    let mut found = Vec::new();
    keys(&value, &mut found);
    assert!(found.len() > 50, "the walk saw the graph");
    // A relay's own address is the one exception (place_tests.rs: no other node carries one).
    for key in found.iter().filter(|k| *k != "relay_address") {
        assert!(!key.split('_').any(|part| banned.contains(&part)), "{key}");
    }
}

#[test]
fn only_a_real_change_is_a_new_shape() {
    let a = graph(vec![peer(7, RankedPath::Direct, None)]).topology;
    let mut b = a.clone();
    b.seq += 5;
    b.timestamp += 1_000;
    b.my_node
        .outbound_edges
        .iter_mut()
        .for_each(|e| e.weight.age_ms += 500);
    assert_eq!(
        super::super::change::shape(&a),
        super::super::change::shape(&b)
    );
    // Control: a new round trip is a change.
    b.my_node
        .outbound_edges
        .iter_mut()
        .for_each(|e| e.weight.rtt_ms = Some(99.0));
    assert_ne!(
        super::super::change::shape(&a),
        super::super::change::shape(&b)
    );
}

#[path = "origin_tests.rs"]
mod origin;
