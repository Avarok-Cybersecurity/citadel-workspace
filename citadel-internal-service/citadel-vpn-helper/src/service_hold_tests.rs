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
