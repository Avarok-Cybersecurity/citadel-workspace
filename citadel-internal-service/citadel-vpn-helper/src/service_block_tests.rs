//! A block the agent asks for and stays with (06 §6.5): it lasts as long as that agent is
//! connected, and its clock starts when the agent goes. The table in force is asked about a real
//! packet at every moment.

use std::num::NonZeroU64;
use std::panic::{catch_unwind, AssertUnwindSafe};

use citadel_vpn::OnAgentGone::{self, Hold, Restore};
use citadel_vpn_helper_client::wire::{Request, Response, HELPER_PROTOCOL};

use crate::core::journal::{Journal, State};
use crate::core::packet::{nft_lets_out, Out};
use crate::engine::Engine;
use crate::fake::{FakeJournal, FakeOs, World};
use crate::service::Service;
use crate::test_plan::{apply, plan_with};

type S = Service<FakeOs, FakeJournal>;

/// The Plan's limit in `test_plan::apply`, in seconds, and the moment every block here is asked.
const LIMIT: u64 = 300;
const ASKED: u64 = 1000;

const AWAY: Request = Request::Hold {
    session_back: false,
};
const BACK: Request = Request::Hold { session_back: true };

fn start(world: &World, now: u64) -> S {
    let engine = Engine::new(FakeOs::new(world), FakeJournal(world.clone()));
    Service::start(engine, NonZeroU64::new(30).unwrap(), now)
}

fn leaves(world: &World) -> bool {
    let out = Out {
        dev: "eth0",
        to: "8.8.8.8".parse().unwrap(),
        port: 443,
        open: false,
    };
    match &world.machine.borrow().rules {
        Some(table) => nft_lets_out(table, &out),
        None => true,
    }
}

fn plan_request(gone: OnAgentGone, v6: bool) -> Request {
    Request::Apply(apply(plan_with(gone, v6)))
}

fn blocked_by_its_agent(world: &World, gone: OnAgentGone) -> S {
    let mut s = start(world, 900);
    let hello = Request::Hello {
        protocol: HELPER_PROTOCOL,
    };
    s.handle(hello, false, 900);
    drop(s.handle(plan_request(gone, false), true, 900));
    let answer = s.handle(AWAY, true, ASKED).response;
    assert_eq!(answer, Response::Held { left_secs: None });
    s
}

#[test]
fn it_blocks_for_as_long_as_the_agent_is_there() {
    for gone in [Hold, Restore] {
        let world = World::new();
        let mut s = blocked_by_its_agent(&world, gone);
        assert!(world.machine.borrow().devices.is_empty());
        for later in [LIMIT, LIMIT + 60, 24 * 60 * 60] {
            s.tick(ASKED + later);
            assert!(!leaves(&world), "{gone:?}: {later}s later");
        }
    }
}

#[test]
fn once_the_agent_goes_its_own_setting_decides() {
    let world = World::new();
    let mut s = blocked_by_its_agent(&world, Hold);
    let went = ASKED + 5_000;
    s.agent_gone(went);
    s.tick(went + LIMIT - 1);
    assert!(!leaves(&world), "the clock began when the agent went");
    s.tick(went + LIMIT);
    assert!(leaves(&world));

    let world = World::new();
    let mut s = blocked_by_its_agent(&world, Restore);
    s.agent_gone(went);
    assert!(leaves(&world), "an agent that stops, set to restore");
}

/// Its agent died with the helper or will be back: neither is a reason to open the network.
#[test]
fn a_restarted_helper_blocks_for_the_whole_limit_whatever_the_setting() {
    for gone in [Hold, Restore] {
        let world = World::new();
        drop(blocked_by_its_agent(&world, gone));
        let back = ASKED + 5_000;
        let mut s = start(&world, back);
        s.tick(back + LIMIT - 1);
        assert!(!leaves(&world), "{gone:?}");
        s.tick(back + LIMIT);
        assert!(leaves(&world), "{gone:?}");
    }
}

/// The same when the helper dies in the middle of the Plan that was to replace the block.
#[test]
fn a_helper_killed_while_replacing_the_block_still_blocks_for_the_whole_limit() {
    let mut kept = 0;
    for changes in 0..40 {
        let world = World::new();
        let mut s = blocked_by_its_agent(&world, Restore);
        world.budget.set(Some(changes));
        let died = catch_unwind(AssertUnwindSafe(|| {
            drop(s.handle(plan_request(Restore, true), true, ASKED + 400));
        }))
        .is_err();
        world.budget.set(None);
        let journal = world.journal.borrow().clone().expect("a journal");
        if !died || Journal::decode(&journal).unwrap().state == State::Up {
            break; // The new Plan is up: its own setting is what a restart follows.
        }
        kept += 1;
        let back = ASKED + 5_000;
        let mut s = start(&world, back);
        s.tick(back + LIMIT - 1);
        assert!(!leaves(&world), "killed at {changes}");
        s.tick(back + LIMIT);
        assert!(leaves(&world), "killed at {changes}");
    }
    assert!(kept > 5, "the apply has many changes: {kept}");
}

/// The agent is back after a restart: only its session being back ends the clock.
#[test]
fn a_returning_agent_keeps_the_clock_until_its_session_is_back() {
    let world = World::new();
    drop(blocked_by_its_agent(&world, Hold));
    let back = ASKED + 5_000;
    let mut s = start(&world, back);
    let away = s.handle(AWAY, true, back + 200).response;
    let left_secs = Some(LIMIT as u32 - 200);
    assert_eq!(away, Response::Held { left_secs }, "the clock it found");
    let there = s.handle(BACK, true, back + 210).response;
    assert_eq!(there, Response::Held { left_secs: None });
    s.tick(back + 10 * LIMIT);
    assert!(!leaves(&world));
}

#[test]
fn an_agent_in_a_restart_loop_does_not_make_the_block_last() {
    let world = World::new();
    let mut s = blocked_by_its_agent(&world, Hold);
    s.agent_gone(ASKED);
    let hello = || Request::Hello {
        protocol: HELPER_PROTOCOL,
    };
    for again in (ASKED + 20..ASKED + LIMIT).step_by(20) {
        s.handle(hello(), false, again);
        s.handle(AWAY, true, again);
        s.tick(again);
        assert!(!leaves(&world), "{}s in", again - ASKED);
        s.agent_gone(again + 5);
    }
    s.tick(ASKED + LIMIT);
    assert!(leaves(&world), "it ends its limit after it began");
}

/// A gap that is known and stays until the Plan says the kill switch and what an agent that stops
/// leaves apart: today `Restore` is all the helper sees of both, so a new Plan over such a tunnel
/// opens the network. When that is fixed this panics no more: take the attribute off.
#[test]
#[should_panic(expected = "opened between two Plans")]
fn a_new_plan_over_a_tunnel_that_restores_opens_no_gap_with_the_kill_switch_on() {
    let world = World::new();
    let mut s = start(&world, 900);
    drop(s.handle(plan_request(Restore, false), true, 900));
    world.events.borrow_mut().clear();
    drop(s.handle(plan_request(Restore, true), true, ASKED));
    let events = world.events.borrow();
    let opened = events.iter().any(|e| e == "remove_rules");
    assert!(!opened, "opened between two Plans: {events:?}");
}

#[test]
fn a_new_plan_takes_over_from_the_block_and_a_failed_one_returns_to_it() {
    for gone in [Hold, Restore] {
        let world = World::new();
        let mut s = blocked_by_its_agent(&world, gone);
        world.events.borrow_mut().clear();
        *world.fail_on.borrow_mut() = Some("add_route");
        let failed = s.handle(plan_request(gone, true), true, ASKED + 400);
        assert!(matches!(failed.response, Response::Refused(_)));
        s.tick(ASKED + 10 * LIMIT);
        assert!(!leaves(&world), "{gone:?}: the block is still the agent's");

        *world.fail_on.borrow_mut() = None;
        let up = s.handle(plan_request(gone, true), true, ASKED + 5_000);
        assert!(matches!(up.response, Response::Applied { .. }), "{gone:?}");
        assert!(!leaves(&world), "{gone:?}: up again");
        let events = world.events.borrow();
        assert!(!events.iter().any(|e| e == "remove_rules"), "{events:?}");
    }
}

/// A block that could not be finished is tried again as a block, also when the journal on disk
/// still says a tunnel that would be restored.
#[test]
fn a_block_that_did_not_finish_is_finished_without_opening() {
    let world = World::new();
    let mut s = start(&world, 900);
    let hello = Request::Hello {
        protocol: HELPER_PROTOCOL,
    };
    s.handle(hello, false, 900);
    drop(s.handle(plan_request(Restore, false), true, 900));
    *world.fail_on.borrow_mut() = Some("save");
    let first = s.handle(AWAY, true, ASKED).response;
    assert!(matches!(first, Response::Refused(_)), "{first:?}");
    let again = s.handle(AWAY, true, ASKED + 1).response;
    assert!(matches!(again, Response::Refused(_)), "never said twice");
    *world.fail_on.borrow_mut() = None;
    s.tick(ASKED + 60);
    assert!(world.machine.borrow().devices.is_empty(), "finished");
    s.tick(ASKED + 10 * LIMIT);
    assert!(!leaves(&world));
    assert_eq!(
        s.handle(AWAY, true, ASKED + 10 * LIMIT).response,
        Response::Held { left_secs: None }
    );
}

/// Changing servers with the kill switch on: a Plan that fails over a tunnel that was up leaves
/// a block that lasts as long as its agent, not one that runs out.
#[test]
fn a_plan_that_fails_over_a_tunnel_blocks_for_as_long_as_the_agent_is_there() {
    let world = World::new();
    let mut s = start(&world, 900);
    drop(s.handle(plan_request(Hold, false), true, 900));
    *world.fail_on.borrow_mut() = Some("add_route");
    let failed = s.handle(plan_request(Hold, true), true, ASKED);
    assert!(matches!(failed.response, Response::Refused(_)));
    s.tick(ASKED + 10 * LIMIT);
    assert!(!leaves(&world));
    s.agent_gone(ASKED + 5_000);
    s.tick(ASKED + 5_000 + LIMIT);
    assert!(leaves(&world), "its clock began when the agent went");
}
