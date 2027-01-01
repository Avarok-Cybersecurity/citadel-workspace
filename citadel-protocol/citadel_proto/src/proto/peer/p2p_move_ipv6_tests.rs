//! Direct over IPv4 before a relay (plan 18.4, part 2), as the selection asks it.

use super::{ipv4_before_relay, MoveAsk};
use crate::proto::peer::p2p_move_slot::MoveSlot;
use crate::proto::peer::p2p_path::P2pPath;
use citadel_types::proto::Family;

/// A pair on direct IPv6 that both ends read moves for and whose IPv4 can be punched.
fn on_ipv6(ipv4_punchable: bool) -> MoveSlot {
    let slot = MoveSlot::default();
    let ipv6 = slot.ipv6();
    ipv6.set_both_read(true);
    ipv6.set_plan(true, ipv4_punchable, true);
    ipv6.carried(Some(Family::V6));
    slot
}

/// The first breach tries IPv4; the second, with the first not yet taken by the loop, goes to
/// the relay. Control: drop `ipv6.breach()` from `ipv4_before_relay` and the second asks IPv4.
#[test]
fn the_first_breach_on_ipv6_tries_ipv4_and_the_next_goes_to_the_relay() {
    let slot = on_ipv6(true);
    assert!(ipv4_before_relay(&slot, P2pPath::Direct));
    assert_eq!(slot.take_ask(), Some(MoveAsk::DirectOver(Family::V4)));
    assert!(!ipv4_before_relay(&slot, P2pPath::Direct));
    assert!(
        slot.ipv6().take_breach(),
        "the breach was not reported for the hold"
    );
}

/// Control: drop `ipv4_punchable()` from `ipv4_before_relay` and the pair tries IPv4.
#[test]
fn a_pair_whose_ipv4_cannot_be_punched_goes_straight_to_the_relay() {
    let slot = on_ipv6(false);
    assert!(!ipv4_before_relay(&slot, P2pPath::Direct));
    assert_eq!(slot.take_ask(), None);
    assert!(slot.ipv6().take_breach());
}

#[test]
fn only_a_direct_route_on_ipv6_tries_ipv4_first() {
    let slot = on_ipv6(true);
    slot.ipv6().carried(Some(Family::V4));
    assert!(!ipv4_before_relay(&slot, P2pPath::Direct));
    let relayed = on_ipv6(true);
    assert!(!ipv4_before_relay(&relayed, P2pPath::Turn));
    let held = on_ipv6(true);
    held.ipv6().publish_hold(true);
    assert!(!ipv4_before_relay(&held, P2pPath::Direct));
}

/// A route is left for another on its own path only when it is dead, or for another volunteer
/// who relays VPN where both ends read that.
#[test]
fn an_ask_for_the_path_the_route_is_on_is_dropped_but_for_a_dead_route_or_another_volunteer() {
    use crate::proto::peer::p2p_move_slot::MoveSlot;
    let slot = MoveSlot::default();
    let to = MoveAsk::To;
    assert!(slot.may_ask(to(P2pPath::Turn), P2pPath::Direct, false));
    assert!(!slot.may_ask(to(P2pPath::Turn), P2pPath::Turn, false));
    assert!(slot.may_ask(to(P2pPath::Turn), P2pPath::Turn, true));
    assert!(slot.may_ask(MoveAsk::OurRelay, P2pPath::Turn, false));
    assert!(!slot.may_ask(to(P2pPath::PeerRelay), P2pPath::PeerRelay, false));
    slot.vpn_wants().set_remake_read(true);
    assert!(slot.may_ask(to(P2pPath::PeerRelay), P2pPath::PeerRelay, false));
    assert!(!slot.may_ask(to(P2pPath::Turn), P2pPath::Turn, false));
}
