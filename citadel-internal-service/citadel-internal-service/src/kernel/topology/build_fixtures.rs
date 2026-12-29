//! The views and graphs the topology tests build from.

use super::super::standby::StandbyRelay;
use super::*;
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

pub(super) fn peer(peer_cid: u64, current: RankedPath, relay: Option<&str>) -> PeerView {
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
        webrtc: false,
        relay_transport: relay.map(|_| TurnTransport::Udp),
    }
}

pub(super) fn graph(peers: Vec<PeerView>) -> Built {
    graph_with(peers, vec![])
}

pub(super) fn graph_with(peers: Vec<PeerView>, standby: Vec<StandbyRelay>) -> Built {
    build(Snapshot {
        policy: Some((PathRanking::OWNER_DEFAULT, PathSwitchConfig::OWNER_DEFAULT)),
        agent_instance: 7,
        seq: 1,
        timestamp_ms: 0,
        me: MeView {
            cid: 99,
            username: "me".into(),
            platform: Some(NodePlatform::NativeMacos),
            nat: None,
        },
        server: ServerView {
            transport: EdgeTransport::C2sTcp,
            web_transport: None,
        },
        peers,
        standby,
    })
}

pub(super) fn all_edges(
    built: &Built,
) -> Vec<&citadel_internal_service_types::NetworkEdge<LinkWeight>> {
    let t = &built.topology;
    std::iter::once(&t.my_node)
        .chain(&t.nodes)
        .flat_map(|n| &n.outbound_edges)
        .collect()
}
