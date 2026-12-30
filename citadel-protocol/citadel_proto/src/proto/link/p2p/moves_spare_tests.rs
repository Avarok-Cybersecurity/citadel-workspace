use super::*;
use crate::proto::link::p2p::moves::agree;
use crate::proto::peer::p2p_path::P2pRoute;
use crate::proto::peer::p2p_path_quality::RouteQuality;
use crate::proto::peer::p2p_rearm::PathControl;
use Leg::{Direct, PeerRelay, ServerRelay, Spare, Turn};

fn terms(to: Option<Leg>, on: Leg) -> Terms {
    Terms { to, on }
}

fn stage(mine: Terms, theirs: Terms, leads: bool) -> Option<PathStage> {
    agree(mine, theirs, leads, true).map(|agreed| agreed.stage)
}

/// Both ends, which pass the terms the other way round, see it alike.
fn both(a: Terms, b: Terms) -> bool {
    let opens = agree_spare(a, b, true);
    assert_eq!(opens, agree_spare(b, a, true));
    opens
}

#[test]
fn either_end_gets_the_pair_a_spare_beside_a_peer_route() {
    for on in [Direct, Turn] {
        let (asks, idle) = (terms(Some(Spare), on), terms(None, on));
        assert!(both(asks, idle));
        assert_eq!(agree(asks, idle, true, true), None, "none moves for it");
        assert!(both(terms(Some(Spare), on), terms(Some(Spare), on)));
    }
    for on in [ServerRelay, PeerRelay] {
        assert!(!both(terms(Some(Spare), on), terms(None, on)));
    }
    assert!(!both(terms(Some(Spare), Direct), terms(None, Turn)));
    assert!(!both(terms(None, Direct), terms(None, Direct)));
    assert!(!agree_spare(
        terms(Some(Spare), Direct),
        terms(None, Direct),
        false
    ));
}

#[test]
fn a_move_goes_before_a_spare_whoever_asks_for_which() {
    let (moves, spares) = (terms(Some(Turn), Direct), terms(Some(Spare), Direct));
    assert!(!both(moves, spares));
    for (mine, theirs) in [(moves, spares), (spares, moves)] {
        assert_eq!(stage(mine, theirs, true), Some(PathStage::Turn));
        assert_eq!(stage(theirs, mine, false), Some(PathStage::Turn));
    }
}

/// IPv6 is only for the better, and a hold on it asks for no move: neither costs a call its spare.
#[test]
fn a_spare_goes_before_a_move_onto_ipv6_and_beside_a_hold_on_it() {
    let spares = terms(Some(Spare), Direct);
    for ipv6 in [Leg::DirectIpv6, Leg::HoldsIpv6] {
        assert!(both(spares, terms(Some(ipv6), Direct)), "{ipv6:?}");
    }
    assert!(!both(spares, terms(Some(Leg::DirectIpv4), Direct)));
    assert!(!both(
        terms(Some(Spare), Turn),
        terms(Some(Leg::TurnOurs), Turn)
    ));
}

fn on(route: P2pRoute, transport: Option<TurnTransport>) -> P2pPathCell {
    let cell = P2pPathCell::server_relayed();
    let mut quality = RouteQuality {
        relay: Default::default(),
        rtt: None,
    };
    quality.relay.transport = transport;
    cell.set_attached(route, quality);
    cell
}

#[test]
fn a_call_that_sends_udp_wants_a_spare_until_it_has_one() {
    let turn = P2pRoute::Turn {
        relayed_both: false,
    };
    for (route, transport, wants) in [
        (P2pRoute::Direct, None, true),
        (turn, Some(TurnTransport::Udp), true),
        (turn, None, true),
        (turn, Some(TurnTransport::Tcp), false),
        (turn, Some(TurnTransport::Tls), false),
    ] {
        let cell = on(route, transport);
        assert!(!wants_spare(&cell), "no call");
        let _call = PathControl::new(cell.clone()).hold();
        assert_eq!(wants_spare(&cell), wants, "{route:?} {transport:?}");
        let _ = cell.standby_slot().kept(turn, None);
        assert!(!wants_spare(&cell), "it has one");
    }
}

#[test]
fn a_call_stops_asking_where_none_can_be_kept_and_the_next_call_asks_again() {
    let start = Instant::now();
    let mut attempts = Attempts::default();
    let mut at = start;
    for _ in 0..ATTEMPTS {
        assert!(attempts.may_try(at, true, false));
        attempts.made(at);
        assert!(
            !attempts.may_try(at + RETRY_AFTER / 2, true, false),
            "too soon"
        );
        at += RETRY_AFTER;
    }
    assert!(!attempts.may_try(at, true, false), "enough for this call");
    assert!(!attempts.may_try(at, false, false), "no call");
    assert!(attempts.may_try(at, true, false), "the next call");
}

#[test]
fn a_spare_that_was_kept_is_not_an_attempt_that_failed() {
    let mut attempts = Attempts::default();
    let mut at = Instant::now();
    for _ in 0..3 * ATTEMPTS {
        assert!(attempts.may_try(at, true, false));
        attempts.made(at);
        at += RETRY_AFTER;
        assert!(!attempts.may_try(at, true, true), "it has one");
    }
}
