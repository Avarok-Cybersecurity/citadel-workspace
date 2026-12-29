//! The topology's wire shape: flat nodes, both agent codecs, no address anywhere.

use super::*;
use crate::InternalServiceResponse;

fn weight() -> LinkWeight {
    LinkWeight {
        rtt_ms: Some(31.5),
        jitter_ms: Some(3.0),
        loss_pct: None,
        throughput_kbps: Some(18_000),
        cost: Cost {
            class: CostClass::Operated,
            policy_cost_weight: 1,
        },
        samples: 12,
        age_ms: 400,
        source: WeightSource::Measured,
        rank: Some(41),
    }
}

fn edge(from: Coordinate, to: Coordinate) -> NetworkEdge<LinkWeight> {
    NetworkEdge {
        from_point: from,
        to_point: to,
        weight: weight(),
        edge_attributes: EdgeMetadata {
            transport: EdgeTransport::TurnUdp,
            transport_known: Some(true),
            path_kind: EdgePathKind::Turn,
            state: EdgeState::Active,
            in_use_by: vec![UsageClass::Msg, UsageClass::Media],
            routes: vec![RouteHop {
                route_id: 1,
                peer_cid: 99,
                hop: 1,
                hops: 2,
            }],
            e2e_encrypted: true,
            hop_security: HopSecurity::NoneRelaySeesCiphertext,
            hop_operator_learns: OperatorView {
                endpoint_ips: true,
                payload_readable: false,
            },
            since_ms: 1_200,
            failure: None,
            bytes: Some(ByteCount { tx: 10, rx: 20 }),
        },
    }
}

fn node(point: Coordinate, kind: NodeKind, label: &str) -> NetworkTopologicalNode<LinkWeight> {
    NetworkTopologicalNode {
        point,
        inbound_edges: vec![],
        outbound_edges: vec![],
        metadata: NodeMetadata {
            kind,
            label: label.into(),
            cid: (kind == NodeKind::Peer).then_some(99),
            platform: None,
            nat: None,
            nat_behaviour: NatBehaviour::Unknown,
            region: (kind == NodeKind::Transformer).then(|| "EU West".into()),
            operator: None,
            presence: NodePresence::Online,
            peer_path: None,
            country: (kind == NodeKind::Transformer).then(|| "DE".into()),
            relay_address: (kind == NodeKind::Transformer).then(|| "turn1.example.net".into()),
            relay_ips: (kind == NodeKind::Transformer)
                .then(|| vec!["203.0.113.7".into(), "2001:db8::7".into()]),
            web_transport: (kind == NodeKind::Transformer).then_some(WebTransportCapability {
                state: WebTransportState::Standby,
            }),
        },
    }
}

pub(super) fn sample() -> LiveNetworkTopology<LinkWeight> {
    let me = Coordinate {
        x: 32768,
        y: 32768,
        z: 0,
    };
    let relay = Coordinate {
        x: 100,
        y: 200,
        z: 1,
    };
    let mut my_node = node(me, NodeKind::Me, "This device");
    my_node.outbound_edges.push(edge(me, relay));
    LiveNetworkTopology {
        schema_version: TOPOLOGY_SCHEMA_VERSION,
        agent_instance: 7,
        seq: 7,
        my_node,
        nodes: vec![node(relay, NodeKind::Transformer, "Avarok relay 1"), peer()],
        timestamp: 1_765_900_000_000,
        omitted_peers: 0,
        policy: Some(PathPolicyReport {
            classes: vec![ClassPolicyReport {
                traffic_class: TrafficClassReport::Unreliable,
                order: vec![PathCategory::OwnedRelay, PathCategory::Direct],
                floor: FloorReport {
                    max_rtt_ms: 300,
                    max_loss_pct: 2.0,
                    max_jitter_ms: 30,
                },
            }],
            opportunistic_upgrade: false,
        }),
    }
}

fn peer() -> NetworkTopologicalNode<LinkWeight> {
    let mut peer = node(Coordinate { x: 9, y: 9, z: 2 }, NodeKind::Peer, "alice");
    peer.metadata.peer_path = Some(PeerPathSummary {
        current: PathCategory::OwnedRelay,
        upgrading: false,
        relayed_both: false,
        breaches: vec![ClassBreaches {
            traffic_class: TrafficClassReport::Unreliable,
            breaches: FloorBreachReport {
                rtt: true,
                loss: false,
                jitter: false,
            },
        }],
        measured: Some(weight()),
    });
    peer
}

pub(super) fn notification() -> InternalServiceResponse {
    InternalServiceResponse::NetworkTopologyNotification(NetworkTopologyNotification {
        cid: 5,
        topology: sample(),
        request_id: None,
    })
}

#[test]
fn a_node_s_coordinate_and_metadata_are_flattened_into_it() {
    let json = serde_json::to_value(sample()).unwrap();
    let me = &json["my_node"];
    assert_eq!((me["x"].as_u64(), me["z"].as_u64()), (Some(32768), Some(0)));
    assert_eq!(me["kind"], "me");
    assert_eq!(me["label"], "This device");
    assert!(
        me.get("point").is_none() && me.get("metadata").is_none(),
        "{me}"
    );
    assert_eq!(json["nodes"][0]["region"], "EU West");
    assert_eq!(json["nodes"][0]["country"], "DE");
    let edge = &me["outbound_edges"][0];
    assert_eq!(
        edge["to_point"],
        serde_json::json!({"x": 100, "y": 200, "z": 1})
    );
    assert_eq!(edge["edge_attributes"]["transport"], "turn_udp");
}

#[test]
fn a_snapshot_round_trips_through_json() {
    let json = serde_json::to_string(&notification()).unwrap();
    let back: InternalServiceResponse = serde_json::from_str(&json).unwrap();
    let InternalServiceResponse::NetworkTopologyNotification(n) = back else {
        panic!("another variant")
    };
    assert_eq!(n.topology, sample());
}

/// The agent's TCP codec is bincode2. A `#[serde(flatten)]` node would fail to encode there,
/// and a failed encode ends the TCP client's connection.
#[test]
fn a_snapshot_round_trips_through_the_tcp_codec() {
    let bytes = bincode2::serialize(&notification()).unwrap();
    let back: InternalServiceResponse = bincode2::deserialize(&bytes).unwrap();
    let InternalServiceResponse::NetworkTopologyNotification(n) = back else {
        panic!("another variant")
    };
    assert_eq!(n.topology, sample());
}

/// Negative control for the test above: the derive this module avoids cannot cross bincode2.
#[test]
fn control_a_serde_flatten_node_cannot_cross_the_tcp_codec() {
    #[derive(serde::Serialize)]
    struct Flattened {
        #[serde(flatten)]
        point: Coordinate,
        label: String,
    }
    let flattened = Flattened {
        point: Coordinate { x: 1, y: 2, z: 3 },
        label: "x".into(),
    };
    assert!(bincode2::serialize(&flattened).is_err());
}

/// An absent optional field (an older or newer writer) reads as `None`.
#[test]
fn absent_optional_metadata_reads_as_none() {
    let json = serde_json::json!({
        "x": 1, "y": 2, "z": 1, "inbound_edges": [], "outbound_edges": [],
        "kind": "workspace_server", "label": "Workspace server",
        "nat_behaviour": "unknown", "presence": "online"
    });
    let node: NetworkTopologicalNode<LinkWeight> = serde_json::from_value(json).unwrap();
    assert_eq!(node.metadata.kind, NodeKind::WorkspaceServer);
    let m = node.metadata;
    assert_eq!(
        (
            m.cid,
            m.region,
            m.country,
            m.relay_address,
            m.relay_ips,
            m.web_transport
        ),
        (None, None, None, None, None, None)
    );
}

#[test]
fn a_relays_web_transport_edge_is_its_state() {
    let json = serde_json::to_value(&sample().nodes[0]).unwrap();
    let expected = serde_json::json!({"state": "standby"});
    assert_eq!(json["web_transport"], expected);
}

#[test]
fn selection_names_are_snake_case() {
    let s = |v: &dyn erased::Ser| v.json();
    assert_eq!(s(&PathCategory::OwnedRelay), r#""owned_relay""#);
    assert_eq!(s(&PathCategory::CloudflareTurn), r#""cloudflare_turn""#);
    assert_eq!(s(&TrafficClassReport::Unreliable), r#""unreliable""#);
    assert_eq!(s(&SelectionReason::BelowFloor), r#""below_floor""#);
    assert_eq!(
        s(&PathWarning::PinnedPathFailing),
        r#""pinned_path_failing""#
    );
}

mod erased {
    pub trait Ser {
        fn json(&self) -> String;
    }
    impl<T: serde::Serialize> Ser for T {
        fn json(&self) -> String {
            serde_json::to_string(self).unwrap()
        }
    }
}
