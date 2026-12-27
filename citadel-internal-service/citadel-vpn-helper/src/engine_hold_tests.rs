//! The kill switch is never lifted by an apply that did not finish, and its clock is the hold's
//! alone (06 §6.5, §6.6; 13.4 leak moments 10 to 12). Over the in-memory ports (fake.rs).

use std::panic::{catch_unwind, AssertUnwindSafe};
use std::time::Duration;

use citadel_vpn::OnAgentGone;
use citadel_vpn_helper_client::wire::Refusal;

use crate::core::journal::{Journal, State};
use crate::engine::Engine;
use crate::fake::{FakeJournal, FakeOs, Machine, World};
use crate::test_plan::{apply, plan_with};

type E = Engine<FakeOs, FakeJournal>;

fn engine(world: &World) -> E {
    Engine::new(FakeOs::new(world), FakeJournal(world.clone()))
}

fn machine(world: &World) -> Machine {
    world.machine.borrow().clone()
}

/// Blocking, with nothing allowed out by a device, and the agent's server still reachable.
fn assert_held(world: &World, what: &str) {
    let rules = machine(world)
        .rules
        .unwrap_or_else(|| panic!("{what}: no rules"));
    assert!(
        rules.contains("reject with icmpx type admin-prohibited"),
        "{what}"
    );
    assert!(
        !rules.contains("oifname \"citvpn0\" accept"),
        "{what}: a device is allowed"
    );
    assert!(rules.contains("meta skgid 47110 accept"), "{what}");
}

fn never_removed(world: &World, what: &str) {
    let events = world.events.borrow();
    assert!(
        !events.iter().any(|e| e == "remove_rules"),
        "{what}: {events:?}"
    );
}

/// A kill-switch tunnel up, its agent gone at 1000: held, with 300 s.
fn held_at_1000(world: &World) -> E {
    let mut e = engine(world);
    drop(e.apply(apply(plan_with(OnAgentGone::Hold, false))).unwrap());
    assert_eq!(e.agent_gone(1000).unwrap(), Some(Duration::from_secs(300)));
    e
}

/// Control: say none once the time is up, and a caller hears "not blocked" over rules in force.
#[test]
fn a_hold_whose_time_is_up_is_said_until_it_is_put_back() {
    let world = World::new();
    let mut e = held_at_1000(&world);
    assert_eq!(e.hold_left(1299), Some(Duration::from_secs(1)));
    assert_eq!(e.hold_left(1300), Some(Duration::ZERO));
    assert_held(&world, "nobody put it back yet");
    assert_eq!(e.tick(1300).unwrap(), None);
    assert_eq!(e.hold_left(1300), None);
    assert_eq!(machine(&world).rules, None);
}

#[test]
fn a_new_plan_over_a_tunnel_with_the_kill_switch_never_opens_a_gap() {
    for fails in [None, Some("add_route")] {
        let world = World::new();
        let mut e = engine(&world);
        drop(e.apply(apply(plan_with(OnAgentGone::Hold, false))).unwrap());
        world.events.borrow_mut().clear();
        *world.fail_on.borrow_mut() = fails;
        let other = apply(plan_with(OnAgentGone::Hold, true));
        let r = e.apply(other);
        never_removed(&world, &format!("{fails:?}"));
        match fails {
            None => assert!(r.is_ok() && !e.holding()),
            Some(_) => {
                assert!(matches!(r, Err(Refusal::Failed { .. })), "{:?}", r.err());
                assert_held(&world, "the fail-over failed");
                assert_eq!(e.hold_left(1000), None, "no clock while the agent is there");
            }
        }
    }
}

#[test]
fn a_failed_apply_over_a_hold_blocks_until_its_agent_goes() {
    for gone in [OnAgentGone::Hold, OnAgentGone::Restore] {
        let world = World::new();
        let mut e = held_at_1000(&world);
        world.events.borrow_mut().clear();
        *world.fail_on.borrow_mut() = Some("add_route");
        let r = e.apply(apply(plan_with(gone, true)));
        assert!(matches!(r, Err(Refusal::Failed { .. })), "{gone:?}");
        never_removed(&world, &format!("{gone:?}"));
        assert_held(&world, &format!("{gone:?}"));
        assert_eq!(e.tick(9000).unwrap(), None, "{gone:?}");
        assert_held(&world, &format!("{gone:?}, long after"));
        assert_eq!(
            e.agent_gone(9000).unwrap(),
            Some(Duration::from_secs(300)),
            "{gone:?}: the held Plan's own answer"
        );
        assert!(
            machine(&world).devices.is_empty(),
            "{gone:?}: its device went"
        );
    }
}

#[test]
fn a_crash_anywhere_in_an_apply_over_a_hold_leaves_the_hold() {
    let clean = machine(&World::new());
    let mut up = 0;
    for k in 0.. {
        let world = World::new();
        let before = {
            let e = held_at_1000(&world);
            drop(e);
            machine(&world)
        };
        world.budget.set(Some(k));
        let done = catch_unwind(AssertUnwindSafe(|| {
            let mut e = engine(&world);
            e.recover(1050).unwrap();
            let up = e.apply(apply(plan_with(OnAgentGone::Restore, true)));
            drop(up);
        }))
        .is_ok();
        world.budget.set(None);
        if done {
            assert!(k > up + 5, "the apply has many changes: {k}, {up} once up");
            break;
        }
        let mut e = engine(&world);
        // Past the write that says up, the new Plan is what a crash ends: this one restores.
        let journal = world.journal.borrow().clone().expect("a journal");
        if Journal::decode(&journal).unwrap().state == State::Up {
            up += 1;
            assert_eq!(e.recover(1100).unwrap(), None, "killed at {k}");
            assert_eq!(machine(&world), clean, "killed at {k}");
            continue;
        }
        assert_eq!(
            e.recover(1100).unwrap(),
            Some(Duration::from_secs(200)),
            "killed at {k}"
        );
        assert_held(&world, &format!("killed at {k}"));
        e.stop().unwrap();
        assert_eq!(machine(&world).rules, None, "killed at {k}");
        assert_eq!(machine(&world).dns, before.dns, "killed at {k}");
    }
}

#[test]
fn only_a_tunnel_losing_its_agent_starts_the_clock() {
    let world = World::new();
    let mut e = held_at_1000(&world);
    for probe in [1100, 1200] {
        // A status probe, or an agent in another version, connecting and going again.
        let left = e.agent_gone(probe).unwrap();
        assert_eq!(left, Some(Duration::from_secs(1300 - probe)), "at {probe}");
    }
    assert_eq!(e.tick(1300).unwrap(), None, "the hold still ends on time");
    assert!(!e.holding());
    assert_eq!(engine(&World::new()).agent_gone(1000).unwrap(), None);
}

#[test]
fn a_release_the_hold_still_owes_is_finished_before_anything_is_begun_over_it() {
    let world = World::new();
    let mut e = held_at_1000(&world);
    world.events.borrow_mut().clear();
    *world.fail_on.borrow_mut() = Some("restore_dns");
    let r = e.apply(apply(plan_with(OnAgentGone::Hold, false)));
    let at = citadel_vpn_helper_client::wire::Stuck::Dns;
    assert_eq!(r.err(), Some(Refusal::RecoveryFailed { at }));
    assert!(e.holding(), "the hold stays");
    assert_held(&world, "refused over an owed release");
    assert!(machine(&world).devices.is_empty(), "nothing was begun");
    *world.fail_on.borrow_mut() = None;
    assert!(e.apply(apply(plan_with(OnAgentGone::Hold, false))).is_ok());
}
