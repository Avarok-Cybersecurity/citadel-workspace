//! The driver's pure half: which moves are offered from each path, and how each is carried out.

use super::*;
use citadel_types::proto::RankedPath::{CloudflareTurn, Direct, OwnedRelay, ServerRelay};
use citadel_types::proto::Step;

fn on(path: P2pPath, upgrading: bool) -> P2pPathStatus {
    P2pPathStatus {
        path,
        relayed_both: false,
        upgrading,
        closed: false,
    }
}

const BOTH: SelectFacts = SelectFacts {
    direct: true,
    turn: Some(OwnedRelay),
};

fn paths(views: &[PathView]) -> Vec<(RankedPath, PathHealth)> {
    views.iter().map(|v| (v.path, v.health)).collect()
}

#[test]
fn a_turn_route_is_ours_or_third_party_by_the_relay_it_is_on() {
    let turn = on(P2pPath::Turn, false);
    assert_eq!(current_path(turn, Some(0), BOTH), OwnedRelay);
    assert_eq!(current_path(turn, Some(10), BOTH), CloudflareTurn);
    // The peer allocated: the plan's own relay names it.
    assert_eq!(current_path(turn, None, BOTH), OwnedRelay);
    let no_turn = SelectFacts {
        direct: true,
        turn: None,
    };
    assert_eq!(current_path(turn, None, no_turn), CloudflareTurn);
    assert_eq!(current_path(on(P2pPath::Direct, false), None, BOTH), Direct);
}

#[test]
fn a_route_through_a_volunteer_is_the_volunteer_class() {
    let peer_relay = on(P2pPath::PeerRelay, false);
    assert_eq!(
        current_path(peer_relay, Some(0), BOTH),
        RankedPath::Volunteer
    );
}

#[test]
fn off_the_server_relay_the_plan_s_paths_are_offered_with_what_the_last_attempt_said() {
    let offered = reachable(ServerRelay, TrafficClass::Reliable, BOTH, None, false);
    assert_eq!(
        paths(&offered),
        [
            (Direct, PathHealth::Working),
            (OwnedRelay, PathHealth::Working)
        ]
    );
    let direct_only = SelectFacts {
        direct: true,
        turn: None,
    };
    let offered = reachable(
        ServerRelay,
        TrafficClass::Unreliable,
        direct_only,
        None,
        false,
    );
    assert_eq!(paths(&offered), [(Direct, PathHealth::Working)]);
}

#[test]
fn messaging_may_leave_turn_for_the_server_relay_and_media_may_not() {
    let reliable = reachable(OwnedRelay, TrafficClass::Reliable, BOTH, None, false);
    assert_eq!(paths(&reliable), [(ServerRelay, PathHealth::Working)]);
    // Media rides datagrams, which the server relay does not carry.
    assert!(reachable(OwnedRelay, TrafficClass::Unreliable, BOTH, None, false).is_empty());
    // Nothing moves a direct route but its own probes, on a pair without sideways moves.
    assert!(reachable(Direct, TrafficClass::Reliable, BOTH, None, false).is_empty());
}

#[test]
fn each_move_is_the_existing_mechanism_and_never_repeated_while_under_way() {
    assert_eq!(
        move_for(on(P2pPath::Turn, false), ServerRelay, false),
        Some(Move::Release)
    );
    assert_eq!(
        move_for(on(P2pPath::ServerRelay, false), Direct, false),
        Some(Move::Upgrade)
    );
    assert_eq!(
        move_for(on(P2pPath::ServerRelay, false), OwnedRelay, false),
        Some(Move::Upgrade)
    );
    // Control: an upgrade already running is not asked for again.
    assert_eq!(
        move_for(on(P2pPath::ServerRelay, true), Direct, false),
        None
    );
    // A pair without sideways moves (an older end, or an unsigned stage) has none.
    assert_eq!(move_for(on(P2pPath::Turn, false), Direct, false), None);
    assert_eq!(
        move_for(on(P2pPath::Direct, false), OwnedRelay, false),
        None
    );
    assert_eq!(
        move_for(on(P2pPath::ServerRelay, false), ServerRelay, false),
        None
    );
}

/// The pure half and the selector together: a TURN route far below messaging's floor is released
/// once the breach has lasted, and a call on the same route is not (it has nowhere to go, and no other path is said to have failed).
#[test]
fn a_sick_turn_route_is_released_for_messaging_but_kept_for_a_call() {
    let run = |traffic| sick_turn(traffic, false);
    let messaging = run(TrafficClass::Reliable);
    assert_eq!(messaging.move_to, Some(ServerRelay));
    assert_eq!(
        move_for(on(P2pPath::Turn, false), ServerRelay, false),
        Some(Move::Release)
    );
    let call = run(TrafficClass::Unreliable);
    assert_eq!(call.move_to, None);
    // Found live: "no other path works right now" was said where no other had been tried.
    assert_eq!(call.selection.warning, None);
}

/// What the selector decides of a TURN route far below the floors, once the breach has lasted.
fn sick_turn(traffic: TrafficClass, movable: bool) -> citadel_types::proto::Step {
    let ranking = PathRanking::OWNER_DEFAULT;
    let cfg = PathSwitchConfig::OWNER_DEFAULT;
    let sick = PathView {
        path: OwnedRelay,
        health: PathHealth::Working,
        measurement: PathMeasurement {
            rtt: Some(Duration::from_millis(900)),
            ..PathMeasurement::NONE
        },
    };
    let mut selector = PathSelector::new(traffic);
    let others = reachable(OwnedRelay, traffic, BOTH, None, movable);
    (0..=12)
        .map(|s| selector.step(Duration::from_secs(s), &sick, &others, &ranking, &cfg))
        .last()
        .unwrap()
}

/// One selector step for a call on `current` (its health given) with what a movable pair offers.
fn call_step(
    selector: &mut PathSelector,
    at: u64,
    current: RankedPath,
    health: PathHealth,
) -> Step {
    let view = PathView {
        path: current,
        health,
        measurement: PathMeasurement::NONE,
    };
    let others = reachable(current, TrafficClass::Unreliable, BOTH, None, true);
    let cfg = PathSwitchConfig::OWNER_DEFAULT;
    selector.step(
        Duration::from_secs(at),
        &view,
        &others,
        &PathRanking::OWNER_DEFAULT,
        &cfg,
    )
}

#[path = "p2p_select_driver_moves_tests.rs"]
mod moves;

#[test]
fn moves_rest_for_min_stay_unless_a_volunteer_is_winding_down() {
    use citadel_types::proto::DrainReason;
    let cfg = PathSwitchConfig::OWNER_DEFAULT;
    let soon = Some(cfg.min_stay - Duration::from_millis(1));
    assert!(super::may_act(None, PathHealth::Working, &cfg));
    assert!(super::may_act(
        Some(cfg.min_stay),
        PathHealth::Working,
        &cfg
    ));
    assert!(!super::may_act(soon, PathHealth::Working, &cfg));
    assert!(!super::may_act(soon, PathHealth::Failed, &cfg));
    let relay_ending = PathHealth::Draining(DrainReason::RelayShuttingDown);
    assert!(!super::may_act(soon, relay_ending, &cfg));
    let withdrawing = PathHealth::Draining(DrainReason::VolunteerWithdrawing);
    assert!(super::may_act(soon, withdrawing, &cfg));
}
