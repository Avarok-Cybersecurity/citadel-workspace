//! A restore that cannot finish (12.3): the helper keeps its journal, names what is stuck, and
//! applies nothing new until a later try puts the machine back. A restore is an "off": its rules
//! come off even then (failing closed is the hold's).

use citadel_vpn::OnAgentGone;
use citadel_vpn_helper_client::wire::{Refusal, Stuck};

use crate::engine::Engine;
use crate::fake::{FakeJournal, FakeOs, Machine, World};
use crate::test_plan::{apply, plan_with};

const NOW: u64 = 10_000;

fn engine(world: &World) -> Engine<FakeOs, FakeJournal> {
    Engine::new(FakeOs::new(world), FakeJournal(world.clone()))
}

fn machine(world: &World) -> Machine {
    world.machine.borrow().clone()
}

fn assert_off(world: &World) {
    assert_eq!(
        machine(world).rules,
        None,
        "an off never leaves a block behind"
    );
}

#[test]
fn a_stop_that_cannot_finish_keeps_the_journal_and_takes_the_rules_off() {
    let world = World::new();
    let before = machine(&world);
    let plan = plan_with(OnAgentGone::Restore, false);
    let mut e = engine(&world);
    drop(e.apply(apply(plan.clone()), NOW).unwrap());
    *world.fail_on.borrow_mut() = Some("remove_route");
    let err = e.stop().unwrap_err();
    assert_eq!(err.at, Stuck::Route);
    assert_eq!(e.stuck(), Some(Stuck::Route));
    assert!(world.journal.borrow().is_some(), "kept for the next try");
    assert_off(&world);
    world.events.borrow_mut().clear();
    let refused = e.apply(apply(plan_with(OnAgentGone::Hold, false)), NOW);
    assert_eq!(
        refused.err(),
        Some(Refusal::RecoveryFailed { at: Stuck::Route })
    );
    assert!(world.events.borrow().is_empty(), "nothing new was begun");
    *world.fail_on.borrow_mut() = None;
    assert_eq!(e.recover(NOW).unwrap(), None);
    assert_eq!(e.stuck(), None);
    assert_eq!(machine(&world), before);
    assert!(world.journal.borrow().is_none());
}

#[test]
fn a_start_whose_recovery_fails_is_stuck_until_a_try_succeeds() {
    let world = World::new();
    let before = machine(&world);
    let plan = plan_with(OnAgentGone::Restore, false);
    drop(engine(&world).apply(apply(plan.clone()), NOW).unwrap()); // the helper died with it up
    *world.fail_on.borrow_mut() = Some("remove_route");
    let mut e = engine(&world);
    assert_eq!(e.recover(NOW).unwrap_err().at, Stuck::Route);
    assert_off(&world);
    assert_eq!(e.recover(NOW).unwrap_err().at, Stuck::Route, "again");
    *world.fail_on.borrow_mut() = None;
    assert_eq!(e.recover(NOW).unwrap(), None);
    assert_eq!(e.stuck(), None);
    assert_eq!(machine(&world), before);
}

#[test]
fn a_journal_that_cannot_be_cleared_or_rules_that_cannot_go_are_named() {
    let world = World::new();
    let mut e = engine(&world);
    drop(
        e.apply(apply(plan_with(OnAgentGone::Restore, false)), NOW)
            .unwrap(),
    );
    *world.fail_on.borrow_mut() = Some("clear");
    assert_eq!(e.stop().unwrap_err().at, Stuck::Journal);
    assert_eq!(e.stuck(), Some(Stuck::Journal));

    let world = World::new();
    *world.journal.borrow_mut() = Some(b"not a journal".to_vec());
    *world.fail_on.borrow_mut() = Some("remove_rules");
    let mut e = engine(&world);
    assert_eq!(e.recover(NOW).unwrap_err().at, Stuck::Rules);
    assert_eq!(e.stuck(), Some(Stuck::Rules));
    *world.fail_on.borrow_mut() = None;
    assert_eq!(e.recover(NOW).unwrap(), None);
    assert_eq!(e.stuck(), None);
}
