//! A session on a direct path showed no relay at all: only the relay a route rode was drawn. Every
//! relay this end was granted is now drawn, idle ones on standby with no route through them.

use super::super::origin::named;
use super::super::standby::granted;
use super::fixtures::{all_edges, graph_with, peer};
use super::*;
use citadel_internal_service_types::{EdgeState, IceServer, NodeKind, NodeOperator};

fn entry(label: &str, priority: u8) -> IceServer {
    IceServer {
        urls: vec!["turn:relay.example:3478".into()],
        username: Some("u".into()),
        credential: Some("c".into()),
        label: Some(label.into()),
        region: Some("US East".into()),
        priority: Some(priority),
        country: Some("US".into()),
    }
}

fn relays(built: &Built) -> Vec<&NetworkTopologicalNode<LinkWeight>> {
    built
        .topology
        .nodes
        .iter()
        .filter(|n| n.metadata.kind == NodeKind::TurnRelay)
        .collect()
}

fn citadel_and_workspace() -> Vec<super::super::standby::StandbyRelay> {
    let citadel = named(&[
        entry("Avarok relay 1", 0),
        entry("Cloudflare (nearest)", 10),
    ]);
    let workspace = named(&[entry("Office relay", 0)]);
    granted(&citadel, &workspace, &|p| p)
}

#[test]
fn a_direct_session_still_shows_every_relay_it_was_granted_on_standby() {
    let built = graph_with(
        vec![peer(7, RankedPath::Direct, None)],
        citadel_and_workspace(),
    );
    let drawn = relays(&built);
    let operator = |label: &str| {
        let node = drawn
            .iter()
            .find(|n| n.metadata.label == label)
            .expect(label);
        node.metadata.operator
    };
    assert_eq!(drawn.len(), 3);
    assert_eq!(operator("Avarok relay 1"), Some(NodeOperator::Avarok));
    assert_eq!(
        operator("Cloudflare (nearest)"),
        Some(NodeOperator::ThirdParty)
    );
    assert_eq!(operator("Office relay"), Some(NodeOperator::WorkspaceHost));
    for node in drawn {
        let hop = all_edges(&built)
            .into_iter()
            .find(|e| e.to_point == node.point)
            .expect("an edge to each relay");
        assert_eq!(hop.from_point, ME);
        assert_eq!(hop.edge_attributes.state, EdgeState::Standby);
        assert!(hop.edge_attributes.routes.is_empty() && hop.edge_attributes.in_use_by.is_empty());
    }
}

#[test]
fn the_relay_a_route_rides_is_drawn_once_and_stays_active() {
    let riding = peer(7, RankedPath::OwnedRelay, Some("Avarok relay 1"));
    let built = graph_with(vec![riding], citadel_and_workspace());
    let ours: Vec<_> = relays(&built)
        .into_iter()
        .filter(|n| n.metadata.label == "Avarok relay 1")
        .collect();
    assert_eq!(ours.len(), 1);
    let hop = all_edges(&built)
        .into_iter()
        .find(|e| e.from_point == ME && e.to_point == ours[0].point)
        .unwrap();
    assert_eq!(hop.edge_attributes.state, EdgeState::Active);
    assert_eq!(hop.edge_attributes.routes.len(), 1);
    assert_eq!(relays(&built).len(), 3);
}

#[test]
fn a_session_granted_no_relay_draws_none() {
    let built = graph_with(
        vec![peer(7, RankedPath::Direct, None)],
        granted(&[], &[], &|p| p),
    );
    assert!(relays(&built).is_empty());
}

/// A standby relay carries what the shell resolved its address to, as a route's relay does.
#[test]
fn a_standby_relay_carries_its_resolved_addresses() {
    let citadel = named(&[entry("Avarok relay 1", 0)]);
    let resolved = |mut p: super::super::origin::RelayPlace| {
        p.ips = Some(vec!["203.0.113.7".into()]);
        p
    };
    let built = graph_with(vec![], granted(&citadel, &[], &resolved));
    let drawn = relays(&built);
    assert_eq!(drawn.len(), 1);
    let m = &drawn[0].metadata;
    assert_eq!(m.relay_address.as_deref(), Some("relay.example"));
    assert_eq!(m.relay_ips, Some(vec!["203.0.113.7".to_owned()]));
}
