//! The driver's sideways moves (P3b): what a pair that carries them is offered, and when a
//! call leaves a working path.

use super::*;

/// On a pair that carries sideways moves (P3b): TURN and Direct are each offered from the other,
/// for both classes; media still never onto the server relay.
#[test]
fn a_movable_pair_is_offered_direct_from_turn_and_turn_from_direct() {
    let call = reachable(OwnedRelay, TrafficClass::Unreliable, BOTH, None, true);
    assert_eq!(paths(&call), [(Direct, PathHealth::Working)]);
    let messaging = reachable(OwnedRelay, TrafficClass::Reliable, BOTH, None, true);
    assert_eq!(
        paths(&messaging),
        [
            (Direct, PathHealth::Working),
            (ServerRelay, PathHealth::Working)
        ]
    );
    for traffic in [TrafficClass::Reliable, TrafficClass::Unreliable] {
        let from_direct = reachable(Direct, traffic, BOTH, None, true);
        assert_eq!(paths(&from_direct), [(OwnedRelay, PathHealth::Working)]);
    }
    // A plan with no TURN relay, or that ruled Direct out, offers nothing new.
    let direct_only = SelectFacts {
        direct: true,
        turn: None,
    };
    assert!(reachable(Direct, TrafficClass::Unreliable, direct_only, None, true).is_empty());
    let turn_only = SelectFacts {
        direct: false,
        turn: Some(OwnedRelay),
    };
    assert!(reachable(OwnedRelay, TrafficClass::Unreliable, turn_only, None, true).is_empty());
}

#[test]
fn a_movable_pair_moves_sideways_both_ways_and_never_media_onto_the_server_relay() {
    let sideways = |from, to| move_for(on(from, false), to, true);
    assert_eq!(
        sideways(P2pPath::Turn, Direct),
        Some(Move::Sideways(P2pPath::Direct))
    );
    assert_eq!(
        sideways(P2pPath::Direct, OwnedRelay),
        Some(Move::Sideways(P2pPath::Turn))
    );
    assert_eq!(
        sideways(P2pPath::Direct, CloudflareTurn),
        Some(Move::Sideways(P2pPath::Turn))
    );
    // Off the server relay is still the campaign's upgrade, and TURN to it still the release.
    assert_eq!(sideways(P2pPath::ServerRelay, Direct), Some(Move::Upgrade));
    assert_eq!(sideways(P2pPath::Turn, ServerRelay), Some(Move::Release));
    assert_eq!(sideways(P2pPath::Direct, Direct), None);
}

/// A sustained floor breach on TURN takes a call on a movable pair to Direct; the same breach on
/// a pair without sideways moves keeps the call where it is (control).
#[test]
fn a_floor_breach_moves_a_call_off_turn_only_on_a_movable_pair() {
    let movable = sick_turn(TrafficClass::Unreliable, true);
    assert_eq!(movable.move_to, Some(Direct));
    assert_eq!(
        move_for(on(P2pPath::Turn, false), Direct, true),
        Some(Move::Sideways(P2pPath::Direct))
    );
    assert_eq!(sick_turn(TrafficClass::Unreliable, false).move_to, None);
}

/// A working relay is kept though Direct is offered (owner: if it works, don't fix it); a
/// drained or failed one is left for Direct, and a drained or failed Direct for TURN.
#[test]
fn a_call_leaves_a_working_path_only_when_drained_or_failed() {
    let drained = PathHealth::Draining(citadel_types::proto::DrainReason::RelayShuttingDown);
    for (from, to) in [(OwnedRelay, Direct), (Direct, OwnedRelay)] {
        let mut selector = PathSelector::new(TrafficClass::Unreliable);
        let stays = (0..=30).map(|s| call_step(&mut selector, s, from, PathHealth::Working));
        assert!(
            stays.into_iter().all(|step| step.move_to.is_none()),
            "{from:?} working"
        );
        for health in [drained, PathHealth::Failed] {
            let mut selector = PathSelector::new(TrafficClass::Unreliable);
            assert_eq!(
                call_step(&mut selector, 30, from, health).move_to,
                Some(to),
                "{health:?}"
            );
        }
    }
}

/// A pin to Direct or to TURN moves the call there; unpinned, it stays where the pin left it.
#[test]
fn a_pin_moves_the_call_both_ways_and_unpinning_stays() {
    for (from, pin) in [(OwnedRelay, Direct), (Direct, OwnedRelay)] {
        let mut selector = PathSelector::new(TrafficClass::Unreliable);
        selector.pin(pin);
        assert_eq!(
            call_step(&mut selector, 30, from, PathHealth::Working).move_to,
            Some(pin)
        );
        let to = move_for(on(P2pPath::Turn, false), pin, true).or(move_for(
            on(P2pPath::Direct, false),
            pin,
            true,
        ));
        assert!(matches!(to, Some(Move::Sideways(_))));
        assert_eq!(
            call_step(&mut selector, 31, pin, PathHealth::Working).move_to,
            None
        );
        selector.unpin();
        let after = (32..=60).map(|s| call_step(&mut selector, s, pin, PathHealth::Working));
        assert!(
            after.into_iter().all(|step| step.move_to.is_none()),
            "unpinned on {pin:?}"
        );
    }
}

/// Found by reading: a sideways move that fails left the pinned path reading "Working", so a pin
/// that cannot be reached never counted as failing.
#[test]
fn a_pin_the_last_move_could_not_reach_reads_as_failed_and_only_the_pin() {
    let offered = || reachable(OwnedRelay, TrafficClass::Reliable, BOTH, None, true);
    let direct_unreached = |leg| leg == P2pPath::Direct;
    let pinned = with_unreached_pin(offered(), Some(Direct), direct_unreached);
    assert_eq!(
        paths(&pinned),
        [
            (Direct, PathHealth::Failed),
            (ServerRelay, PathHealth::Working)
        ]
    );
    for (pin, reached) in [
        (None, false),
        (Some(ServerRelay), false),
        (Some(Direct), true),
    ] {
        let views = with_unreached_pin(offered(), pin, |leg| direct_unreached(leg) && !reached);
        assert_eq!(paths(&views), paths(&offered()), "{pin:?}");
    }
}

#[test]
fn a_move_that_ended_short_of_its_path_is_remembered_until_one_is_made() {
    let cell = P2pPathCell::server_relayed();
    let slot = cell.move_slot();
    assert!(!slot.could_not_reach(P2pPath::Direct));
    slot.move_ended(P2pPath::Direct, false);
    assert!(slot.could_not_reach(P2pPath::Direct) && !slot.could_not_reach(P2pPath::Turn));
    slot.move_ended(P2pPath::Direct, true);
    assert!(!slot.could_not_reach(P2pPath::Direct));
}
