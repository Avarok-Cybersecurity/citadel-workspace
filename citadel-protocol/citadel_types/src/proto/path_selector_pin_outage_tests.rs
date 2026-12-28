//! A pin is a preference: a path that stays broken is left for the outage and taken up again,
//! and no pin gives up a route that works (`path_selector_sim`).

use super::sim::{reliable_on_direct, Sim};
use super::*;
use crate::proto::RankedPath::{CloudflareTurn, Direct, OwnedRelay, ServerRelay};

fn pinned_direct_that_failed() -> Sim {
    let mut sim = reliable_on_direct();
    sim.selector.pin(Direct);
    sim.run(1);
    sim.set(Direct, PathHealth::Failed);
    sim
}

#[test]
fn a_pinned_path_that_failed_for_fifteen_seconds_is_left_and_taken_up_again() {
    let mut sim = pinned_direct_that_failed();
    let kept = sim.run(15);
    assert_eq!((sim.current, kept.selection.overridden), (Direct, false));
    let left = sim.run(2);
    assert_eq!(sim.current, OwnedRelay, "Auto's choice for the outage");
    assert_eq!(left.selection.pin, Some(Direct), "the pin stays recorded");
    assert!(left.selection.overridden && left.selection.pinned());
    assert_eq!(
        (left.selection.reason, left.selection.warning),
        (SelectReason::Failed, Some(SelectWarning::PinnedPathFailing))
    );
    // While it is out, the pin is still asked for whenever Auto is content where it is.
    assert_eq!(sim.run(20).move_to, Some(Direct));
    assert_eq!(sim.current, OwnedRelay);
    sim.set(Direct, PathHealth::Working);
    let back = sim.run(2);
    assert_eq!(sim.current, Direct);
    assert_eq!(
        (
            back.selection.reason,
            back.selection.overridden,
            back.selection.warning
        ),
        (SelectReason::Pinned, false, None)
    );
}

#[test]
fn each_outage_is_given_its_own_fifteen_seconds() {
    let mut sim = pinned_direct_that_failed();
    sim.run(10);
    sim.set(Direct, PathHealth::Working);
    sim.run(1);
    sim.set(Direct, PathHealth::Failed);
    let step = sim.run(10);
    assert_eq!((sim.current, step.selection.overridden), (Direct, false));
    // Control: the same ten seconds more without the recovery is past the patience.
    let mut sim = pinned_direct_that_failed();
    sim.run(20);
    assert_eq!(sim.current, OwnedRelay);
}

#[test]
fn during_the_outage_auto_leaves_a_path_that_fails_too() {
    let mut sim = pinned_direct_that_failed();
    sim.run(17);
    assert_eq!(sim.current, OwnedRelay);
    sim.set(OwnedRelay, PathHealth::Failed);
    sim.run(2);
    assert_eq!(sim.current, CloudflareTurn);
}

#[test]
fn a_pin_to_the_server_relay_never_releases_a_working_route() {
    let on_relay = || {
        Sim::new(
            TrafficClass::Reliable,
            OwnedRelay,
            &[(OwnedRelay, Some(40)), (ServerRelay, None)],
        )
    };
    let mut sim = on_relay();
    sim.selector.pin(ServerRelay);
    let step = sim.run(60);
    assert_eq!((sim.current, step.move_to), (OwnedRelay, None));
    assert_eq!(step.selection.pin, Some(ServerRelay));
    assert_eq!(
        (step.selection.overridden, step.selection.warning),
        (false, None),
        "nothing failed"
    );
    // The route parked itself as idle: the pin holds the server relay from then on.
    sim.current = ServerRelay;
    let parked = sim.run(60);
    assert_eq!(sim.current, ServerRelay);
    assert_eq!(parked.selection.reason, SelectReason::Pinned);
    // Control: a route that fails is still left, and for the pinned path.
    let mut sim = on_relay();
    sim.selector.pin(ServerRelay);
    sim.run(1);
    sim.set(OwnedRelay, PathHealth::Failed);
    sim.run(2);
    assert_eq!(sim.current, ServerRelay);
}

#[test]
fn a_pin_to_the_server_relay_on_a_direct_route_warns_of_nothing() {
    let mut sim = Sim::new(TrafficClass::Reliable, Direct, &[(Direct, Some(20))]);
    sim.selector.pin(ServerRelay);
    let step = sim.run(60);
    assert_eq!((step.move_to, step.selection.warning), (None, None));
    assert!(!step.selection.overridden);
}
