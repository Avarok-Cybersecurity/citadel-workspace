use super::{PeerIpv6Upgrade, PeerOn, PeerRoute};
use crate::family::DuringCall;
use crate::family_upgrade::tests::policy;
use crate::{Family, Millis};
use std::time::Duration;

const V4: PeerOn = PeerOn::Direct(Family::V4);
const V6: PeerOn = PeerOn::Direct(Family::V6);

/// The route on `on`, 40 ms and no loss.
fn on(on: PeerOn) -> PeerRoute {
    PeerRoute {
        on,
        movable: true,
        call_holds: false,
        relay_may_leave: true,
        ipv6_on_both: true,
        rtt: Some(Duration::from_millis(40)),
        loss_permille: Some(0),
        breached: false,
    }
}

fn at_ms(on_: PeerOn, rtt_ms: u64) -> PeerRoute {
    PeerRoute {
        rtt: Some(Duration::from_millis(rtt_ms)),
        ..on(on_)
    }
}

fn at(secs: u64) -> Millis {
    Millis(secs * 1000)
}

fn pair() -> PeerIpv6Upgrade {
    PeerIpv6Upgrade::new(policy(DuringCall::Wait))
}

/// A pair moved onto IPv6 at 30 s from a direct IPv4 route of 40 ms.
fn moved() -> PeerIpv6Upgrade {
    let mut pair = pair();
    assert_eq!(pair.step(on(V4), at(0)), Some(Family::V6));
    pair
}

#[test]
fn a_direct_route_on_ipv4_asks_for_ipv6_and_nothing_else_does() {
    let _ = moved();
    let mut pair = pair();
    assert_eq!(pair.step(on(V6), at(0)), None);
    assert_eq!(pair.step(on(PeerOn::Other), at(30)), None);
    let unmovable = PeerRoute {
        movable: false,
        ..on(V4)
    };
    assert_eq!(pair.step(unmovable, at(60)), None);
}

/// Control: drop the hold of a failed punch in `settle` and the second ask comes at 60 s.
#[test]
fn a_failed_punch_holds_ipv6_back() {
    let mut pair = moved();
    assert_eq!(
        pair.step(on(V4), at(30)),
        None,
        "asked again with the punch failed"
    );
    assert!(pair.ipv6_held(at(30)));
    assert_eq!(pair.step(on(V4), at(629)), None);
    assert_eq!(pair.step(on(V4), at(631)), Some(Family::V6));
}

/// Control: make `Hold::earn` use `bars.hold_down` alone and the second hold ends at 1261 s.
#[test]
fn a_hold_earned_again_doubles() {
    let mut pair = moved();
    assert_eq!(pair.step(on(V4), at(30)), None);
    assert_eq!(pair.step(on(V4), at(631)), Some(Family::V6));
    assert_eq!(pair.step(on(V4), at(661)), None);
    assert!(pair.ipv6_held(at(1860)), "the second hold did not double");
    assert!(!pair.ipv6_held(at(1862)));
}

/// Control: never reset `earned` and the breach after an hour on IPv6 holds for 20 minutes.
#[test]
fn a_route_that_held_on_ipv6_returns_the_hold_to_its_base() {
    let mut pair = moved();
    assert_eq!(pair.step(on(V4), at(30)), None);
    assert_eq!(pair.step(on(V4), at(631)), Some(Family::V6));
    for secs in (661..=661 + 3600).step_by(30) {
        assert_eq!(pair.step(on(V6), at(secs)), None);
    }
    let breach = PeerRoute {
        breached: true,
        ..on(V6)
    };
    let _ = pair.step(breach, at(4300));
    assert!(pair.ipv6_held(at(4899)));
    assert!(
        !pair.ipv6_held(at(4901)),
        "the hold did not return to its base"
    );
}

/// Control: drop the trial in `compare` and the slow route stays.
#[test]
fn a_route_worse_than_the_ipv4_one_it_left_goes_back_at_once() {
    let mut pair = moved();
    assert_eq!(pair.step(at_ms(V6, 70), at(30)), Some(Family::V4));
    assert!(pair.ipv6_held(at(30)));
}

#[test]
fn a_route_that_turns_clearly_worse_goes_back_and_holds() {
    let mut pair = moved();
    assert_eq!(pair.step(at_ms(V6, 45), at(30)), None);
    assert_eq!(pair.step(at_ms(V6, 45), at(60)), None);
    assert_eq!(pair.step(at_ms(V6, 200), at(90)), None);
    assert_eq!(pair.step(at_ms(V6, 200), at(120)), None);
    assert_eq!(pair.step(at_ms(V6, 200), at(150)), Some(Family::V4));
    assert_eq!(pair.step(on(V4), at(180)), None, "moved up inside the hold");
}

/// A punch that cut the route failed too; the heal back onto IPv4 does not lift the hold.
#[test]
fn a_heal_after_a_failed_punch_keeps_the_hold() {
    let mut pair = moved();
    assert_eq!(pair.step(on(PeerOn::Other), at(30)), None);
    assert_eq!(pair.step(on(V4), at(60)), None, "a heal lifted the hold");
    assert_eq!(pair.step(on(V4), at(631)), Some(Family::V6));
}

/// IPv6 appearing mid-call moves nothing. Control: ignore `call_holds` and the first assertion
/// fails.
#[test]
fn ipv6_appearing_mid_call_moves_nothing() {
    let in_call = |route: PeerRoute| PeerRoute {
        call_holds: true,
        ..route
    };
    let mut waits = pair();
    assert_eq!(waits.step(in_call(on(V4)), at(0)), None);
    let mut runs = PeerIpv6Upgrade::new(policy(DuringCall::Move));
    assert_eq!(runs.step(in_call(on(V4)), at(0)), Some(Family::V6));
}

/// Control: let a held IPv6 leave a relay over IPv4 in `upgrade` and the last ask is IPv4.
#[test]
fn a_breach_on_ipv6_holds_it_and_a_relay_is_not_left_for_ipv4() {
    let mut pair = pair();
    let breach = PeerRoute {
        breached: true,
        ..on(V6)
    };
    assert_eq!(pair.step(breach, at(0)), None);
    assert!(pair.ipv6_held(at(0)));
    assert_eq!(pair.step(on(PeerOn::Relay), at(30)), None);
}

#[test]
fn a_relay_is_left_for_ipv6_on_the_period_and_held_after_a_failure() {
    let mut pair = pair();
    assert_eq!(pair.step(on(PeerOn::Relay), at(0)), Some(Family::V6));
    assert_eq!(pair.step(on(PeerOn::Relay), at(30)), None);
    assert_eq!(pair.step(on(PeerOn::Relay), at(631)), Some(Family::V6));
    let pinned = PeerRoute {
        relay_may_leave: false,
        ..on(PeerOn::Relay)
    };
    assert_eq!(first_ask(pinned), None);
}

/// Without an external IPv6 address on both ends nothing is asked. Control: drop
/// `route.ipv6_on_both` from `upgrade` and both assertions fail.
#[test]
fn nothing_is_asked_without_ipv6_on_both_ends() {
    for on_ in [V4, PeerOn::Relay] {
        let one_sided = PeerRoute {
            ipv6_on_both: false,
            ..on(on_)
        };
        assert_eq!(first_ask(one_sided), None);
    }
}

fn first_ask(route: PeerRoute) -> Option<Family> {
    pair().step(route, at(0))
}

/// Control: give an unmeasured route a verdict in `compare` and it goes back.
#[test]
fn a_route_not_measured_yet_is_not_judged() {
    let mut pair = moved();
    let unmeasured = PeerRoute {
        rtt: None,
        loss_permille: None,
        ..on(V6)
    };
    assert_eq!(pair.step(unmeasured, at(30)), None);
    assert_eq!(pair.step(at_ms(V6, 45), at(60)), None);
}

/// A route that lands on IPv6 mid-call, by a heal or a move that landed late, stays there for the
/// call even when slower than the IPv4 it left; the measured way back waits for the call to end.
/// Control: ignore `call_holds` in `step` and the move back is asked mid-call.
#[test]
fn a_route_landing_on_ipv6_mid_call_stays_until_the_call_ends() {
    let mut pair = moved();
    let in_call = PeerRoute {
        call_holds: true,
        ..at_ms(V6, 200)
    };
    assert_eq!(pair.step(in_call, at(30)), None);
    assert_eq!(pair.step(in_call, at(60)), None, "went back mid-call");
    assert_eq!(pair.step(at_ms(V6, 200), at(90)), Some(Family::V4));
}

/// The floor does not wait for a call: a breach mid-call holds IPv6 at once.
#[test]
fn a_breach_mid_call_holds_ipv6_at_once() {
    let mut pair = pair();
    let breach = PeerRoute {
        breached: true,
        call_holds: true,
        ..on(V6)
    };
    assert_eq!(pair.step(breach, at(0)), None);
    assert!(pair.ipv6_held(at(0)));
}
