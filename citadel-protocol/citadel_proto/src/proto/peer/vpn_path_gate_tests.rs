use super::*;
use crate::proto::peer::p2p_path::P2pRoute;
use crate::proto::peer::vpn_route_fixtures::{gates, on_turn};
use citadel_types::proto::PathKind;
use RelayClass::{Ours, ThirdParty};

const NOT_OURS: Option<VpnPathRefusal> = Some(VpnPathRefusal::RelayNotOurs {
    path: PathKind::Turn,
});
const CLOSED: Option<VpnPathRefusal> = Some(VpnPathRefusal::RelayNotAllowed {
    path: PathKind::Turn,
});

#[test]
fn a_citadel_route_with_the_switch_on_carries_vpn() {
    assert_eq!(on_turn(Some(Ours), gates(true)).vpn_refusal(), None);
}

#[test]
fn a_citadel_route_with_the_switch_off_drops_vpn() {
    assert_eq!(on_turn(Some(Ours), gates(false)).vpn_refusal(), CLOSED);
}

#[test]
fn a_cloudflare_route_with_the_switch_on_drops_vpn() {
    assert_eq!(
        on_turn(Some(ThirdParty), gates(true)).vpn_refusal(),
        NOT_OURS
    );
}

/// An older peer never says whose relay it allocated, and a relay nobody spoke for is one the
/// route records as `None`: both read as not ours.
#[test]
fn an_unknown_relay_or_an_older_peer_drops_vpn() {
    assert_eq!(on_turn(None, gates(true)).vpn_refusal(), NOT_OURS);
    let older = RelayClass::of_route([Some(Ours), None]);
    assert_eq!(on_turn(Some(older), gates(true)).vpn_refusal(), NOT_OURS);
}

#[test]
fn the_route_moving_changes_the_answer_for_the_next_packet() {
    let cell = on_turn(Some(ThirdParty), gates(true));
    assert_eq!(cell.vpn_refusal(), NOT_OURS);
    cell.set(P2pRoute::Direct);
    assert_eq!(cell.vpn_refusal(), None, "direct needs no relay of ours");
}

#[test]
fn a_closed_rule_is_told_apart_from_a_relay_that_is_not_ours() {
    for on in [P2pPath::Direct, P2pPath::ServerRelay, P2pPath::PeerRelay] {
        assert_eq!(vpn_refusal(true, on, None), None, "{on:?} reads no owner");
        let closed = VpnPathRefusal::RelayNotAllowed { path: on.kind() };
        assert_eq!(vpn_refusal(false, on, Some(Ours)), Some(closed));
    }
    assert_eq!(vpn_refusal(false, P2pPath::Turn, Some(ThirdParty)), CLOSED);
}
