//! What a connection gets (06 §6.1): the greeting says whether a hold is in force, and Stop is
//! honoured from the installed agent whatever version it greeted with, or before any greeting.

use std::num::NonZeroU64;

use citadel_vpn::OnAgentGone;
use citadel_vpn_helper_client::wire::{Refusal, Request, Response, HELPER_PROTOCOL};

use crate::engine::Engine;
use crate::fake::{FakeJournal, FakeOs, World};
use crate::service::Service;
use crate::test_plan::{apply, plan_with};

/// Any explicit period: nothing here leaves a restore unfinished.
const EVERY: u64 = 30;

fn service(world: &World) -> Service<FakeOs, FakeJournal> {
    let engine = Engine::new(FakeOs::new(world), FakeJournal(world.clone()));
    Service::start(engine, NonZeroU64::new(EVERY).unwrap(), 900)
}

fn hello(protocol: u16) -> Request {
    Request::Hello { protocol }
}

/// A kill-switch tunnel applied through the service, then its agent gone at 1000.
fn held(world: &World) -> Service<FakeOs, FakeJournal> {
    let mut s = service(world);
    assert!(s.handle(hello(HELPER_PROTOCOL), false, 900).greeted);
    let a = Request::Apply(apply(plan_with(OnAgentGone::Hold, false)));
    let up = s.handle(a, true, 900);
    assert!(matches!(up.response, Response::Applied { .. }));
    drop(up);
    s.agent_gone(1000);
    s
}

#[test]
fn the_greeting_says_a_hold_is_in_force_and_for_how_long() {
    let world = World::new();
    let mut s = service(&world);
    let none = Response::Welcome {
        protocol: HELPER_PROTOCOL,
        hold_left_secs: None,
    };
    assert_eq!(s.handle(hello(HELPER_PROTOCOL), false, 900).response, none);
    let mut s = held(&world);
    let answer = s.handle(hello(HELPER_PROTOCOL), false, 1100);
    assert_eq!(
        answer.response,
        Response::Welcome {
            protocol: HELPER_PROTOCOL,
            hold_left_secs: Some(200),
        }
    );
    assert!(answer.greeted);
}

#[test]
fn stop_is_honoured_after_another_version_or_no_greeting_at_all() {
    for greeting in [Some(HELPER_PROTOCOL + 1), None] {
        let world = World::new();
        let mut s = held(&world);
        let mut greeted = false;
        if let Some(protocol) = greeting {
            let answer = s.handle(hello(protocol), false, 1100);
            assert_eq!(
                answer.response,
                Response::Update {
                    helper: HELPER_PROTOCOL
                }
            );
            greeted = answer.greeted;
        }
        assert!(!greeted);
        let a = Request::Apply(apply(plan_with(OnAgentGone::Hold, false)));
        let refused = s.handle(a, greeted, 1100).response;
        assert_eq!(
            refused,
            Response::Refused(Refusal::NotGreeted),
            "{greeting:?}"
        );
        assert_eq!(
            s.handle(Request::Stop, greeted, 1100).response,
            Response::Stopped
        );
        assert_eq!(
            world.machine.borrow().rules,
            None,
            "{greeting:?}: the hold is off"
        );
        assert!(world.journal.borrow().is_none(), "{greeting:?}");
    }
}

/// Each way the agent's connection ends, against each answer to an agent that goes: only an agent
/// that goes without a word is let out by `Restore`.
#[test]
fn asked_to_hold_first_it_blocks_whatever_the_plan_says_of_an_agent_that_goes() {
    for gone in [OnAgentGone::Hold, OnAgentGone::Restore] {
        for asked in [true, false] {
            let world = World::new();
            let mut s = service(&world);
            s.handle(hello(HELPER_PROTOCOL), false, 900);
            drop(s.handle(Request::Apply(apply(plan_with(gone, false))), true, 900));
            if asked {
                for (at, left_secs) in [(1000, 300), (1050, 250)] {
                    let held = Response::Held { left_secs };
                    assert_eq!(s.handle(Request::Hold, true, at).response, held);
                }
            }
            s.agent_gone(1100);
            let blocks = asked || gone == OnAgentGone::Hold;
            let blocked = || world.machine.borrow().rules.is_some();
            assert_eq!(blocked(), blocks, "{gone:?} asked={asked}");
            if !blocks {
                continue;
            }
            // Its clock began when it was asked, not when the agent then went.
            let end = if asked { 1300 } else { 1400 };
            // Across a restart of the helper too.
            let engine = Engine::new(FakeOs::new(&world), FakeJournal(world.clone()));
            let mut s = Service::start(engine, NonZeroU64::new(EVERY).unwrap(), 1150);
            s.tick(end - 1);
            assert!(blocked(), "{gone:?} asked={asked}");
            s.tick(end);
            assert!(!blocked(), "{gone:?} asked={asked}: ten minutes at most");
        }
    }
}

#[test]
fn turning_it_off_ends_a_block_that_was_asked_for() {
    let world = World::new();
    let clean = world.machine.borrow().clone();
    let mut s = service(&world);
    s.handle(hello(HELPER_PROTOCOL), false, 900);
    let restores = Request::Apply(apply(plan_with(OnAgentGone::Restore, false)));
    drop(s.handle(restores, true, 900));
    s.handle(Request::Hold, true, 1000);
    s.agent_gone(1001);
    // The agent let go, so the person's "off" comes on a connection of its own.
    assert_eq!(
        s.handle(Request::Stop, false, 1010).response,
        Response::Stopped
    );
    assert_eq!(*world.machine.borrow(), clean);
}

#[test]
fn with_nothing_up_or_no_greeting_there_is_nothing_to_hold() {
    let world = World::new();
    let mut s = service(&world);
    let refused = |r| Response::Refused(r);
    assert_eq!(
        s.handle(Request::Hold, false, 900).response,
        refused(Refusal::NotGreeted)
    );
    assert_eq!(
        s.handle(Request::Hold, true, 900).response,
        refused(Refusal::NothingToHold)
    );
}
