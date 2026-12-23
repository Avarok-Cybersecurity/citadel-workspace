//! A call on TURN and a volunteer (VOLUNTEER-RELAY.md §2.7): the held route is offered off TURN
//! when the pair carries sideways moves, taken only when measurably better than the TURN route
//! itself (held for `sustain`, past the margins, losing no more), and left for TURN again only when
//! the volunteer must be left; a working volunteer is never left for TURN, so the two cannot flap.

use std::time::Duration;

use citadel_types::proto::volunteer::TunnelRoute;
use citadel_types::proto::RankedPath::{CloudflareTurn, OwnedRelay, Volunteer};
use citadel_types::proto::{
    DrainReason, PathClasses, PathHealth, PathMeasurement, PathRanking, PathSelector,
    PathSwitchConfig, PathView, RankedPath, TrafficClass,
};

use super::{established_volunteer, reachable, with_volunteer, SelectFacts};
use crate::proto::peer::p2p_path::{P2pPath, P2pPathStatus};
use crate::proto::peer::p2p_select_driver::{move_for, Move};

const CALL: TrafficClass = TrafficClass::Unreliable;

fn measured(rtt_ms: u64, loss: f64) -> PathMeasurement {
    PathMeasurement {
        rtt: Some(Duration::from_millis(rtt_ms)),
        jitter: None,
        loss_pct: Some(loss),
        throughput_kbps: None,
        samples: 30,
        age: Some(Duration::ZERO),
        measured_for: Duration::from_secs(60),
    }
}

/// A volunteer who helps with calls, as the lab's does.
fn route(measurement: PathMeasurement) -> TunnelRoute {
    TunnelRoute {
        granted: PathClasses::ALL,
        measurement,
        closing: false,
    }
}

fn view(path: RankedPath, health: PathHealth, measurement: PathMeasurement) -> PathView {
    PathView {
        path,
        health,
        measurement,
    }
}

fn turn(measurement: PathMeasurement) -> PathView {
    view(CloudflareTurn, PathHealth::Working, measurement)
}

fn offered(current: RankedPath, movable: bool, granted: PathClasses) -> Vec<RankedPath> {
    let r = TunnelRoute {
        granted,
        ..route(measured(20, 0.0))
    };
    let views = with_volunteer(
        Vec::new(),
        current,
        Some(&r),
        PathClasses::ALL,
        CALL,
        movable,
    );
    views.iter().map(|v| v.path).collect()
}

#[test]
fn the_route_is_offered_off_turn_only_to_a_pair_that_moves_sideways() {
    assert_eq!(offered(CloudflareTurn, true, PathClasses::ALL), [Volunteer]);
    assert_eq!(offered(OwnedRelay, true, PathClasses::ALL), [Volunteer]);
    assert!(offered(CloudflareTurn, false, PathClasses::ALL).is_empty());
    assert!(
        offered(CloudflareTurn, true, PathClasses::NONE).is_empty(),
        "the volunteer does not help with calls"
    );
}

fn established(current: &PathView, volunteer: PathView, pin: Option<RankedPath>) -> bool {
    let cfg = PathSwitchConfig::OWNER_DEFAULT;
    established_volunteer(current, pin, Some(&volunteer), None, &cfg)
}

fn working(measurement: PathMeasurement) -> PathView {
    view(Volunteer, PathHealth::Working, measurement)
}

#[test]
fn a_volunteer_measurably_better_than_turn_is_taken_on_the_owner_s_defaults() {
    const { assert!(!PathSwitchConfig::OWNER_DEFAULT.opportunistic_upgrade) };
    let on_turn = turn(measured(120, 0.0));
    assert!(established(&on_turn, working(measured(30, 0.0)), None));
    assert!(
        !established(&on_turn, working(measured(110, 0.0)), None),
        "inside the margins"
    );
    assert!(
        !established(&on_turn, working(measured(30, 1.0)), None),
        "loses more than TURN"
    );
    assert!(
        !established(&on_turn, working(PathMeasurement::NONE), None),
        "unmeasured"
    );
}

#[test]
fn a_pin_a_withdrawing_volunteer_or_an_unmeasured_turn_route_moves_nothing() {
    let on_turn = turn(measured(120, 0.0));
    let fast = working(measured(30, 0.0));
    assert!(!established(&on_turn, fast, Some(CloudflareTurn)));
    let withdrawing = view(
        Volunteer,
        PathHealth::Draining(DrainReason::VolunteerWithdrawing),
        measured(30, 0.0),
    );
    assert!(!established(&on_turn, withdrawing, None));
    assert!(!established(&turn(PathMeasurement::NONE), fast, None));
    let failing = view(CloudflareTurn, PathHealth::Failed, measured(120, 0.0));
    assert!(
        !established(&failing, fast, None),
        "a failed route is the switch rule's to replace"
    );
}

fn status(path: P2pPath) -> P2pPathStatus {
    P2pPathStatus {
        path,
        relayed_both: false,
        upgrading: false,
        closed: false,
    }
}

#[test]
fn turn_and_the_volunteer_move_sideways_both_ways_only_on_a_movable_pair() {
    let to_volunteer = move_for(status(P2pPath::Turn), Volunteer, true);
    assert_eq!(to_volunteer, Some(Move::Sideways(P2pPath::PeerRelay)));
    assert_eq!(move_for(status(P2pPath::Turn), Volunteer, false), None);
    let back = move_for(status(P2pPath::PeerRelay), CloudflareTurn, true);
    assert_eq!(back, Some(Move::Sideways(P2pPath::Turn)));
    assert_eq!(
        move_for(status(P2pPath::PeerRelay), CloudflareTurn, false),
        None
    );
    assert_eq!(
        move_for(status(P2pPath::Direct), Volunteer, true),
        None,
        "Direct is never left for a volunteer"
    );
}

fn facts() -> SelectFacts {
    SelectFacts {
        direct: true,
        turn: Some(CloudflareTurn),
    }
}

#[test]
fn from_the_volunteer_only_turn_is_offered_and_only_to_a_movable_pair() {
    let paths = |movable| -> Vec<RankedPath> {
        let views = reachable(Volunteer, CALL, facts(), None, movable);
        views.iter().map(|v| v.path).collect()
    };
    assert_eq!(paths(true), [CloudflareTurn]);
    assert!(paths(false).is_empty());
}

/// What the call's selection wants while on the volunteer, past every rest, with TURN reachable
/// and measured as `turn`; the volunteer's route is in `health`.
fn wanted_on_volunteer(health: PathHealth, turn: PathMeasurement) -> Option<RankedPath> {
    let cfg = PathSwitchConfig::OWNER_DEFAULT;
    let ranking = PathRanking::OWNER_DEFAULT;
    let current = view(Volunteer, health, measured(30, 0.0));
    let mut others = reachable(Volunteer, CALL, facts(), None, true);
    others.iter_mut().for_each(|v| v.measurement = turn);
    let mut selector = PathSelector::new(CALL);
    let _ = selector.step(Duration::ZERO, &current, &others, &ranking, &cfg);
    let later = cfg.min_stay + cfg.sustain + Duration::from_secs(1);
    selector
        .step(later, &current, &others, &ranking, &cfg)
        .move_to
}

#[test]
fn a_working_volunteer_is_not_left_for_turn_so_the_two_cannot_flap() {
    let faster_turn = measured(10, 0.0);
    assert_eq!(wanted_on_volunteer(PathHealth::Working, faster_turn), None);
}

#[test]
fn a_withdrawing_or_failed_volunteer_is_left_for_turn() {
    let draining = PathHealth::Draining(DrainReason::VolunteerWithdrawing);
    let turn = measured(120, 0.0);
    assert_eq!(wanted_on_volunteer(draining, turn), Some(CloudflareTurn));
    assert_eq!(
        wanted_on_volunteer(PathHealth::Failed, turn),
        Some(CloudflareTurn)
    );
}
