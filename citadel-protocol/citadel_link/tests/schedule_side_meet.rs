//! Side attempts on a pair ordered by its traffic (`PeerCaps::ordered_by_traffic`, protocol
//! 0.12.14): each meets the peer before its first stage, so both ends run it in the order they
//! agree there; a pair without the capability re-runs the last meeting's plan (the control).

mod common;

use citadel_link::schedule::{Action, Side, World};
use citadel_link::{
    LinkCommand, LinkEvent, LinkState, LossCause, PathAttemptOutcome, PathStage, PeerCaps,
    RouteKind,
};
use common::*;

const ORDERED: PeerCaps = PeerCaps {
    ordered_by_traffic: true,
    ..ALL
};

fn meetings(w: &World, side: Side) -> usize {
    w.count(side, |c| matches!(c, LinkCommand::Rendezvous { .. }))
}

fn last_outcome(w: &World, side: Side) -> PathAttemptOutcome {
    let last = w.party(side).events.iter().rev().find_map(|e| match e {
        LinkEvent::Path(o) => Some(o.clone()),
        _ => None,
    });
    last.expect("an outcome")
}

fn route(w: &World, side: Side) -> RouteKind {
    let LinkState::Up { route, .. } = w.state(side) else {
        panic!("{side:?} is not up");
    };
    route.kind
}

#[test]
fn a_lost_route_on_an_ordered_pair_meets_before_its_side_attempt() {
    for (caps, met_again) in [(ORDERED, true), (ALL, false)] {
        let mut w = up(caps);
        w.apply(Action::Lose(LossCause::RouteLost));
        w.run_to_quiescence(500).unwrap();
        w.check().unwrap();
        for side in [Side::A, Side::B] {
            assert_eq!(
                route(&w, side),
                RouteKind::Direct,
                "{side:?}: back on Direct"
            );
            assert_eq!(meetings(&w, side), 1 + met_again as usize, "{caps:?}");
            let first = last_outcome(&w, side).stages.first().map(|s| s.stage);
            assert_eq!(
                first == Some(PathStage::Coordination),
                met_again,
                "{caps:?}"
            );
        }
    }
}

#[test]
fn an_upgrade_on_an_ordered_pair_meets_first() {
    let mut w = up(ORDERED);
    w.apply(Action::Lose(LossCause::Released));
    w.run_to_quiescence(500).unwrap();
    assert_eq!(route(&w, Side::A), RouteKind::ServerRelay);
    let before = meetings(&w, Side::A);
    for side in [Side::A, Side::B] {
        w.step(side, citadel_link::LinkInput::UpgradeRequested);
    }
    w.run_to_quiescence(500).unwrap();
    w.check().unwrap();
    assert_eq!(meetings(&w, Side::A), before + 1);
    assert_eq!(route(&w, Side::A), RouteKind::Direct);
}

/// The meeting cannot happen (the server is gone): the side attempt ends, reported with the
/// failed meeting, and the link stays up on the relay, never degraded.
#[test]
fn a_side_meeting_that_fails_leaves_the_link_on_the_relay() {
    let mut w = up(ORDERED);
    w.apply(Action::ServerDown);
    w.apply(Action::Lose(LossCause::RouteLost));
    w.run_to_quiescence(500).unwrap();
    for side in [Side::A, Side::B] {
        assert_eq!(route(&w, side), RouteKind::ServerRelay, "{side:?}");
        let last = last_outcome(&w, side);
        assert_eq!(last.path, None, "{side:?}: no route came of it");
        let stages: Vec<_> = last
            .stages
            .iter()
            .map(|s| (s.stage, s.result.is_ok()))
            .collect();
        assert_eq!(stages, [(PathStage::Coordination, false)], "{side:?}");
    }
}
