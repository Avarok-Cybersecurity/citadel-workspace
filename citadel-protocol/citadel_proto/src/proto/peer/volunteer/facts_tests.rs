use std::sync::Arc;
use std::time::Duration;

use citadel_types::proto::volunteer::{LegState, PeerDirectory, RelayScope};
use embedded_semver::Semver;

use super::facts::{LivePeers, PeerFacts};
use crate::constants::PEER_RELAY_SINCE;

fn at(patch: u8) -> Option<u32> {
    Some(Semver::new(0, 12, patch as usize).to_u32().unwrap())
}

fn facts(direct: bool, version: Option<u32>) -> PeerFacts {
    PeerFacts {
        version,
        direct,
        max_datagram: Some(1252),
        rtt: Some(Duration::from_millis(9)),
    }
}

fn gate() -> Option<u32> {
    at(PEER_RELAY_SINCE.2)
}

#[test]
fn a_peer_is_known_only_while_its_pair_is_live() {
    let peers = LivePeers::new(None);
    assert_eq!(peers.leg(5), LegState::NotMyPeer);
    assert!(!peers.live(5) && !peers.at_gate(5));
    peers.update(5, facts(true, gate()));
    assert!(peers.live(5) && peers.at_gate(5));
    assert_eq!(peers.leg(5), LegState::Direct);
    peers.remove(5);
    assert_eq!(peers.leg(5), LegState::NotMyPeer);
}

#[test]
fn a_peer_below_the_gate_or_of_unknown_version_is_not_at_it() {
    let peers = LivePeers::new(None);
    peers.update(5, facts(true, at(PEER_RELAY_SINCE.2 - 1)));
    peers.update(6, facts(true, None));
    assert!(!peers.at_gate(5) && !peers.at_gate(6));
}

#[test]
fn a_relayed_peer_has_no_leg_to_measure() {
    let peers = LivePeers::new(None);
    peers.update(5, facts(false, gate()));
    assert_eq!(peers.leg(5), LegState::NotDirect);
    assert_eq!((peers.leg_datagram(5), peers.rtt(5)), (None, None));
}

#[test]
fn an_update_reports_whether_anything_changed() {
    let peers = LivePeers::new(None);
    assert!(peers.update(5, facts(true, gate())));
    assert!(!peers.update(5, facts(true, gate())));
    let mut shrunk = facts(true, gate());
    shrunk.max_datagram = Some(1100);
    assert!(peers.update(5, shrunk));
}

#[test]
fn the_workspace_is_every_live_peer_and_a_trusted_node_needs_the_application() {
    let without = LivePeers::new(None);
    without.update(5, facts(true, gate()));
    assert!(without.in_scope(5, &RelayScope::SameWorkspace));
    assert!(!without.in_scope(9, &RelayScope::SameWorkspace), "not live");
    assert!(
        !without.in_scope(5, &RelayScope::TrustedNode("ops".into())),
        "fail closed"
    );

    let with = LivePeers::new(Some(Arc::new(|peer, node| peer == 5 && node == "ops")));
    with.update(5, facts(true, gate()));
    with.update(6, facts(true, gate()));
    assert!(with.in_scope(5, &RelayScope::TrustedNode("ops".into())));
    assert!(!with.in_scope(6, &RelayScope::TrustedNode("ops".into())));
    assert!(
        !with.in_scope(9, &RelayScope::TrustedNode("ops".into())),
        "not live"
    );
}
