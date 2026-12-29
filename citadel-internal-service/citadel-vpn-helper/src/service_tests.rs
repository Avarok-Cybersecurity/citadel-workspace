//! The service over the in-memory ports (fake.rs says why they exist): a helper whose recovery
//! fails still answers, says so, refuses new tunnels, and recovers on a request or its schedule.

use std::num::NonZeroU64;

use citadel_vpn::OnAgentGone;
use citadel_vpn_helper_client::wire::{Refusal, Response, Stuck, HELPER_PROTOCOL};

use crate::engine::Engine;
use crate::fake::{FakeJournal, FakeOs, World};
use crate::service::Service;
use crate::service_time::Gone;
use crate::test_plan::{apply, plan_with};

const NOW: u64 = 10_000;
/// Any explicit period: the tests name the times around it.
const EVERY: u64 = 30;

/// A helper that died with a tunnel up, started again while undoing a route fails.
fn stuck_start() -> (World, Service<FakeOs, FakeJournal>) {
    let world = World::new();
    let plan = plan_with(OnAgentGone::Restore, false);
    let mut first = Engine::new(FakeOs::new(&world), FakeJournal(world.clone()));
    drop(first.apply(apply(plan)).unwrap());
    drop(first);
    *world.fail_on.borrow_mut() = Some("remove_route");
    let engine = Engine::new(FakeOs::new(&world), FakeJournal(world.clone()));
    let every = NonZeroU64::new(EVERY).unwrap();
    (world.clone(), Service::start(engine, every, NOW))
}

fn welcome() -> Response {
    Response::Welcome {
        protocol: HELPER_PROTOCOL,
        hold_left_secs: None,
        ended: None,
    }
}

#[test]
fn a_failed_recovery_is_the_greeting_and_new_tunnels_are_refused() {
    let (world, mut s) = stuck_start();
    let at = s.engine.stuck().expect("stuck from the start");
    assert_eq!(at, Stuck::Route);
    assert_eq!(
        s.greet(HELPER_PROTOCOL, NOW),
        Response::RecoveryFailed { at }
    );
    let refused = s.apply(apply(plan_with(OnAgentGone::Hold, false)), NOW);
    assert_eq!(refused.err(), Some(Refusal::RecoveryFailed { at }));
    assert!(
        world.machine.borrow().devices.is_empty(),
        "no device opened"
    );
    assert_eq!(
        world.machine.borrow().rules,
        None,
        "the restore was an off: no block is left meanwhile"
    );
    assert_eq!(
        s.greet(HELPER_PROTOCOL + 1, NOW),
        Response::Update {
            helper: HELPER_PROTOCOL
        },
        "the version is still checked first"
    );
}

#[test]
fn a_greeting_or_a_request_tries_again() {
    let (world, mut s) = stuck_start();
    *world.fail_on.borrow_mut() = None;
    assert_eq!(s.greet(HELPER_PROTOCOL, NOW + 1), welcome());
    assert_eq!(s.engine.stuck(), None);

    let (world, mut s) = stuck_start();
    *world.fail_on.borrow_mut() = None;
    let up = s.apply(apply(plan_with(OnAgentGone::Hold, false)), NOW + 1);
    assert!(up.is_ok(), "{:?}", up.err());
}

#[test]
fn the_schedule_tries_again_every_period_and_only_while_stuck() {
    let (world, mut s) = stuck_start();
    assert!(!s.due(NOW + EVERY - 1));
    assert!(s.due(NOW + EVERY));
    assert!(s.due(NOW - EVERY), "a clock that went back still counts");
    s.tick(NOW + EVERY);
    assert!(s.engine.stuck().is_some(), "still failing");
    assert!(!s.due(NOW + EVERY), "the try just made restarts the period");
    *world.fail_on.borrow_mut() = None;
    s.tick(NOW + 2 * EVERY - 1);
    assert!(s.engine.stuck().is_some(), "not yet due");
    s.tick(NOW + 2 * EVERY);
    assert_eq!(s.engine.stuck(), None);
    assert!(world.journal.borrow().is_none());
    assert!(
        !s.due(NOW + 10 * EVERY),
        "never due when nothing is unfinished"
    );
}

#[test]
fn a_stop_that_fails_is_reported_and_the_helper_carries_on() {
    let world = World::new();
    let engine = Engine::new(FakeOs::new(&world), FakeJournal(world.clone()));
    let mut s = Service::start(engine, NonZeroU64::new(EVERY).unwrap(), NOW);
    assert_eq!(s.greet(HELPER_PROTOCOL, NOW), welcome());
    let up = s.apply(apply(plan_with(OnAgentGone::Restore, false)), NOW);
    drop(up.unwrap());
    *world.fail_on.borrow_mut() = Some("remove_route");
    assert!(matches!(s.stop(), Err(Refusal::RecoveryFailed { .. })));
    s.agent_gone(Gone::Closed, NOW);
    s.tick(NOW + EVERY);
    assert!(s.engine.stuck().is_some());
    assert!(matches!(
        s.greet(HELPER_PROTOCOL, NOW + EVERY),
        Response::RecoveryFailed { .. }
    ));
}
