//! A restore that cannot finish (12.3): the helper keeps its journal, names what is stuck, and
//! applies nothing new until a later try puts the machine back. A restore is an "off": its rules
//! come off even then (failing closed is the hold's).

use citadel_vpn::OnAgentGone;
use citadel_vpn_helper_client::wire::{Refusal, Stuck};

use crate::core::journal::{Journal, State};
use crate::engine::Engine;
use crate::fake::{FakeJournal, FakeOs, Machine, World};
use crate::test_plan::{apply, plan_with};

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
    drop(e.apply(apply(plan.clone())).unwrap());
    *world.fail_on.borrow_mut() = Some("remove_route");
    let err = e.stop().unwrap_err();
    assert_eq!(err.at, Stuck::Route);
    assert_eq!(e.stuck(), Some(Stuck::Route));
    assert!(world.journal.borrow().is_some(), "kept for the next try");
    assert_off(&world);
    world.events.borrow_mut().clear();
    let refused = e.apply(apply(plan_with(OnAgentGone::Hold, false)));
    assert_eq!(
        refused.err(),
        Some(Refusal::RecoveryFailed { at: Stuck::Route })
    );
    assert!(world.events.borrow().is_empty(), "nothing new was begun");
    *world.fail_on.borrow_mut() = None;
    e.recover().unwrap();
    assert_eq!(e.stuck(), None);
    assert_eq!(machine(&world), before);
    assert!(world.journal.borrow().is_none());
}

#[test]
fn a_start_whose_recovery_fails_is_stuck_until_a_try_succeeds() {
    let world = World::new();
    let before = machine(&world);
    let plan = plan_with(OnAgentGone::Restore, false);
    drop(engine(&world).apply(apply(plan.clone())).unwrap()); // the helper died with it up
    *world.fail_on.borrow_mut() = Some("remove_route");
    let mut e = engine(&world);
    assert_eq!(e.recover().unwrap_err().at, Stuck::Route);
    assert_off(&world);
    assert_eq!(e.recover().unwrap_err().at, Stuck::Route, "again");
    *world.fail_on.borrow_mut() = None;
    e.recover().unwrap();
    assert_eq!(e.stuck(), None);
    assert_eq!(machine(&world), before);
}

#[test]
fn a_journal_that_cannot_be_cleared_or_rules_that_cannot_go_are_named() {
    let world = World::new();
    let mut e = engine(&world);
    drop(
        e.apply(apply(plan_with(OnAgentGone::Restore, false)))
            .unwrap(),
    );
    *world.fail_on.borrow_mut() = Some("clear");
    assert_eq!(e.stop().unwrap_err().at, Stuck::Journal);
    assert_eq!(e.stuck(), Some(Stuck::Journal));

    let world = World::new();
    *world.journal.borrow_mut() = Some(b"not a journal".to_vec());
    *world.fail_on.borrow_mut() = Some("remove_rules");
    let mut e = engine(&world);
    assert_eq!(e.recover().unwrap_err().at, Stuck::Journal);
    assert_eq!(e.stop().unwrap_err().at, Stuck::Rules);
    assert_eq!(e.recover().unwrap_err().at, Stuck::Rules);
    assert_eq!(e.stuck(), Some(Stuck::Rules));
    *world.fail_on.borrow_mut() = None;
    e.recover().unwrap();
    assert_eq!(e.stuck(), None);
}

/// A first start that fails under the kill switch is an "off" (12.3 rule 4): its journal says so
/// before the first undo, so a restart that finds the undo unfinished restores, never holds.
#[test]
fn a_failed_first_start_whose_undo_sticks_is_restored_after_a_restart_not_held() {
    let world = World::new();
    let before = machine(&world);
    *world.fail_on.borrow_mut() = Some("add_route|remove_route");
    let mut e = engine(&world);
    let refused = e.apply(apply(plan_with(OnAgentGone::Hold, false)));
    assert_eq!(
        refused.err(),
        Some(Refusal::RecoveryFailed { at: Stuck::Route })
    );
    let kept = Journal::decode(world.journal.borrow().as_ref().unwrap()).unwrap();
    assert_eq!(kept.state, State::Stopping, "marked before the first undo");
    drop(e); // the machine restarts: nothing of it is left in the kernel
    *world.fail_on.borrow_mut() = None;
    engine(&world).recover().unwrap();
    assert_eq!(machine(&world), before, "restored, not held");
}

/// A tool that could not run changed nothing: its undo is stuck on the tool, never on a block
/// the kernel does not hold.
#[test]
fn a_tool_that_could_not_run_is_not_reported_as_rules_that_block() {
    let world = World::new();
    let mut e = engine(&world);
    drop(
        e.apply(apply(plan_with(OnAgentGone::Restore, false)))
            .unwrap(),
    );
    *world.fail_on.borrow_mut() = Some("norun:remove_rules");
    assert_eq!(e.stop().unwrap_err().at, Stuck::Tool);
    *world.fail_on.borrow_mut() = Some("remove_rules");
    assert_eq!(
        e.stop().unwrap_err().at,
        Stuck::Rules,
        "a refusal is still Rules"
    );
}

/// The same for an "off" over a hold a new Plan was begun on: neither is held after a restart.
#[test]
fn an_off_during_an_unfinished_apply_over_a_hold_is_an_off_after_a_restart() {
    let world = World::new();
    let before = machine(&world);
    let mut e = engine(&world);
    drop(e.apply(apply(plan_with(OnAgentGone::Hold, false))).unwrap());
    e.agent_gone().unwrap();
    *world.fail_on.borrow_mut() = Some("set_dns|remove_route");
    let stuck = e.apply(apply(plan_with(OnAgentGone::Hold, true))).err();
    let at = Stuck::Route;
    assert_eq!(stuck, Some(Refusal::RecoveryFailed { at }));
    assert_eq!(e.stop().unwrap_err().at, at);
    assert_off(&world);
    drop(e);
    *world.fail_on.borrow_mut() = None;
    let mut e = engine(&world);
    e.recover().unwrap();
    assert!(!e.is_blocking());
    assert_eq!(machine(&world), before);
}
