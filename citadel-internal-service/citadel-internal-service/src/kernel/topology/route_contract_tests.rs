//! The wire's own words for a route, as the UI reads them: each `RouteHop.hop` is 1-based, and a
//! selection's nodes run from this device to the peer, both included. The agent once sent hops
//! from 0 and a selection's relays alone, so the path panel listed no route and said no path had
//! been reported, for every peer.

use super::fixtures::{all_edges, graph, peer};
use super::*;
use citadel_internal_service_types::{NatBehaviour, NodeKind};
use citadel_sdk::prelude::{IpTranslationClass, PortTranslationClass};

fn hops_of(built: &Built, peer_cid: u64) -> Vec<(u8, u8)> {
    let mut hops: Vec<(u8, u8)> = all_edges(built)
        .into_iter()
        .flat_map(|e| &e.edge_attributes.routes)
        .filter(|r| r.peer_cid == peer_cid)
        .map(|r| (r.hop, r.hops))
        .collect();
    hops.sort_unstable();
    hops
}

#[test]
fn every_route_numbers_its_hops_from_one() {
    let built = graph(vec![
        peer(7, RankedPath::Direct, None),
        peer(8, RankedPath::OwnedRelay, Some("Avarok relay 1")),
        peer(9, RankedPath::ServerRelay, None),
    ]);
    assert_eq!(hops_of(&built, 7), vec![(1, 1)]);
    assert_eq!(hops_of(&built, 8), vec![(1, 2), (2, 2)]);
    assert_eq!(hops_of(&built, 9), vec![(1, 2), (2, 2)]);
}

#[test]
fn a_selection_walks_from_this_device_to_the_peer() {
    let built = graph(vec![
        peer(7, RankedPath::Direct, None),
        peer(8, RankedPath::CloudflareTurn, Some("Cloudflare (nearest)")),
    ]);
    let direct = &built.routes[&7];
    assert_eq!(direct.walk(), vec![ME, direct.peer]);
    let relayed = &built.routes[&8];
    assert_eq!(relayed.walk(), vec![ME, relayed.hops[0], relayed.peer]);
}

fn snapshot_with_my_nat(nat: Option<NatClass>) -> Built {
    build(Snapshot {
        policy: None,
        agent_instance: 7,
        seq: 1,
        timestamp_ms: 0,
        me: MeView {
            cid: 99,
            username: "me".into(),
            platform: Some(NodePlatform::NativeMacos),
            nat,
        },
        server: ServerView {
            transport: EdgeTransport::C2sTcp,
            web_transport: None,
        },
        peers: vec![peer(7, RankedPath::Direct, None)],
        standby: vec![],
    })
}

#[test]
fn this_device_shows_the_nat_its_last_attempt_measured() {
    let cone = NatClass {
        ip_translation: IpTranslationClass::Constant,
        port_translation: PortTranslationClass::Identity,
        ipv6_enabled: false,
    };
    let me = snapshot_with_my_nat(Some(cone)).topology.my_node.metadata;
    assert_eq!(me.kind, NodeKind::Me);
    assert_eq!(me.nat_behaviour, NatBehaviour::Cone);
    // Control: nothing measured is said as unknown, never guessed.
    let unknown = snapshot_with_my_nat(None).topology.my_node.metadata;
    assert_eq!(unknown.nat_behaviour, NatBehaviour::Unknown);
}
