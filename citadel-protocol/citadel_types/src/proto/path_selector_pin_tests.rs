//! Pins over the simulated network (`path_selector_sim`): held and warned about. What follows a
//! long outage: `path_selector_pin_outage_tests`.

use super::sim::{reliable_on_direct, Sim};
use super::*;
use crate::proto::RankedPath::{CloudflareTurn, Direct, OwnedRelay};

#[test]
fn a_pinned_path_that_fails_is_kept_with_a_warning() {
    let mut sim = reliable_on_direct();
    sim.run(1);
    sim.selector.pin(Direct);
    let pinned = sim.run(1);
    assert!(pinned.changed && pinned.selection.pinned());
    assert_eq!(pinned.selection.reason, SelectReason::Pinned);
    sim.set(Direct, PathHealth::Failed);
    let step = sim.run(5);
    assert_eq!(sim.current, Direct);
    assert_eq!(step.move_to, None);
    assert_eq!(
        step.selection.warning,
        Some(SelectWarning::PinnedPathFailing)
    );
    // Control: the same failure, unpinned, is left at once.
    let mut sim = reliable_on_direct();
    sim.run(1);
    sim.set(Direct, PathHealth::Failed);
    sim.run(2);
    assert_ne!(sim.current, Direct);
}

#[test]
fn a_pinned_path_below_its_floor_is_kept_with_a_warning() {
    let mut sim = reliable_on_direct();
    sim.selector.pin(Direct);
    sim.run(1);
    sim.set_rtt(Direct, 900);
    let step = sim.run(15);
    assert_eq!(sim.current, Direct);
    assert_eq!(
        step.selection.warning,
        Some(SelectWarning::PinnedPathBelowFloor)
    );
}

#[test]
fn pinning_another_path_moves_the_class_there() {
    let mut sim = reliable_on_direct();
    sim.run(1);
    sim.selector.pin(CloudflareTurn);
    sim.run(2);
    assert_eq!(sim.current, CloudflareTurn);
    let step = sim.last.unwrap();
    assert_eq!(
        (step.selection.reason, step.selection.pinned()),
        (SelectReason::Pinned, true)
    );
    // A pin on a path that does not work asks for it, warns, and is not overridden.
    sim.selector.pin(OwnedRelay);
    sim.set(OwnedRelay, PathHealth::Failed);
    let step = sim.run(3);
    assert_eq!(sim.current, CloudflareTurn);
    assert_eq!(step.move_to, Some(OwnedRelay));
    assert_eq!(
        step.selection.warning,
        Some(SelectWarning::PinnedPathFailing)
    );
}

#[test]
fn unpinning_returns_to_auto_which_keeps_a_working_path() {
    let mut sim = reliable_on_direct();
    sim.selector.pin(CloudflareTurn);
    sim.run(3);
    assert_eq!(sim.current, CloudflareTurn);
    sim.selector.unpin();
    let step = sim.run(1);
    assert!(step.changed && !step.selection.pinned());
    assert_eq!(step.selection.reason, SelectReason::Unpinned);
    sim.run(60);
    assert_eq!(sim.current, CloudflareTurn, "Auto stays on a working path");
}

#[test]
fn unpinning_a_failing_pin_lets_auto_leave_it() {
    let mut sim = reliable_on_direct();
    sim.selector.pin(Direct);
    sim.run(1);
    sim.set(Direct, PathHealth::Failed);
    sim.run(3);
    assert_eq!(sim.current, Direct);
    sim.selector.unpin();
    sim.run(2);
    assert_eq!(sim.current, OwnedRelay);
    // Control: left pinned, it stays.
    let mut sim = reliable_on_direct();
    sim.selector.pin(Direct);
    sim.run(1);
    sim.set(Direct, PathHealth::Failed);
    sim.run(5);
    assert_eq!(sim.current, Direct);
}

#[test]
fn with_no_working_alternative_the_need_is_reported() {
    let mut sim = Sim::new(
        TrafficClass::Unreliable,
        Direct,
        &[(Direct, Some(20)), (OwnedRelay, Some(40))],
    );
    sim.set(OwnedRelay, PathHealth::Failed);
    sim.run(1);
    sim.set(Direct, PathHealth::Failed);
    let step = sim.run(1);
    assert_eq!(
        step.selection.warning,
        Some(SelectWarning::NoWorkingAlternative)
    );
    // Control: once the relay works again the move is made and the warning goes.
    sim.set(OwnedRelay, PathHealth::Working);
    let step = sim.run(2);
    assert_eq!((sim.current, step.selection.warning), (OwnedRelay, None));
}
