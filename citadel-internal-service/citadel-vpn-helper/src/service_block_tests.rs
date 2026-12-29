//! A block the agent asks for (06 §6.5), and what becomes of it when that agent goes, comes back or
//! has a new Plan. The table in force is asked about a real packet at every moment. That no time
//! ends it is in service_lasting_tests.rs.

use std::num::NonZeroU64;
use std::panic::{catch_unwind, AssertUnwindSafe};

use citadel_vpn::OnAgentGone::{self, Hold, Restore};
use citadel_vpn_helper_client::wire::{Refusal, Request, Response, HELPER_PROTOCOL};

use crate::core::journal::{Journal, State};
use crate::core::packet::{nft_lets_out, Out};
use crate::engine::Engine;
use crate::fake::{FakeJournal, FakeOs, World};
use crate::service::Service;
use crate::service_time::Gone;
use crate::test_plan::{apply, plan_with};

pub(crate) type S = Service<FakeOs, FakeJournal>;

/// The moment every block here is asked for.
pub(crate) const ASKED: u64 = 1000;
pub(crate) const DAY: u64 = 24 * 60 * 60;

pub(crate) fn start(world: &World, now: u64) -> S {
    let engine = Engine::new(FakeOs::new(world), FakeJournal(world.clone()));
    Service::start(engine, NonZeroU64::new(30).unwrap(), now)
}

pub(crate) fn leaves(world: &World) -> bool {
    let out = Out {
        dev: "eth0",
        to: "8.8.8.8".parse().unwrap(),
        port: 443,
        open: false,
        agent: false,
    };
    match &world.machine.borrow().rules {
        Some(table) => nft_lets_out(table, &out),
        None => true,
    }
}

pub(crate) fn plan_request(gone: OnAgentGone, v6: bool) -> Request {
    Request::Apply(apply(plan_with(gone, v6)))
}

pub(crate) fn blocked_by_its_agent(world: &World, gone: OnAgentGone) -> S {
    let mut s = start(world, 900);
    let hello = Request::Hello {
        protocol: HELPER_PROTOCOL,
    };
    s.handle(hello, false, 900);
    drop(s.handle(plan_request(gone, false), true, 900));
    let answer = s.handle(Request::Hold, true, ASKED).response;
    assert_eq!(answer, Response::Held);
    s
}

#[test]
fn it_blocks_for_as_long_as_the_agent_is_there() {
    for gone in [Hold, Restore] {
        let world = World::new();
        let mut s = blocked_by_its_agent(&world, gone);
        assert!(world.machine.borrow().devices.is_empty());
        for later in [60, DAY] {
            s.tick(ASKED + later);
            assert!(!leaves(&world), "{gone:?}: {later}s later");
        }
    }
}

#[test]
fn once_the_agent_goes_its_own_setting_decides() {
    let world = World::new();
    let mut s = blocked_by_its_agent(&world, Hold);
    s.agent_gone(Gone::Closed);
    assert!(!leaves(&world), "the kill switch stays");
    assert_eq!(s.engine.state(), Some(&State::Holding));

    let world = World::new();
    let mut s = blocked_by_its_agent(&world, Restore);
    s.agent_gone(Gone::Closed);
    assert!(leaves(&world), "an agent that stops, set to restore");
}

/// The helper dies in the middle of the Plan that was to replace the block.
#[test]
fn a_helper_killed_while_replacing_the_block_still_blocks() {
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
        let mut s = start(&world, ASKED + DAY);
        s.tick(ASKED + 2 * DAY);
        assert!(!leaves(&world), "killed at {changes}");
    }
    assert!(kept > 5, "the apply has many changes: {kept}");
}

/// An agent that is back has what the one before it left: its word makes that its own, and from then
/// on its setting decides again.
#[test]
fn a_block_is_a_returning_agents_once_it_says_so() {
    for word in [Request::Hold, Request::Alive] {
        let world = World::new();
        drop(blocked_by_its_agent(&world, Restore));
        let mut s = start(&world, ASKED);
        let hello = Request::Hello {
            protocol: HELPER_PROTOCOL,
        };
        s.handle(hello, false, ASKED);
        s.agent_gone(Gone::Closed);
        assert!(!leaves(&world), "one that only greeted changes nothing");
        s.handle(word.clone(), true, ASKED);
        assert!(!leaves(&world), "{word:?}");
        s.agent_gone(Gone::Closed);
        assert!(leaves(&world), "{word:?}: its own, and set to restore");
    }
}

#[test]
fn an_agent_in_a_restart_loop_neither_lifts_the_block_nor_is_refused_one() {
    let world = World::new();
    let mut s = blocked_by_its_agent(&world, Hold);
    for again in (ASKED..ASKED + 2_000).step_by(20) {
        s.agent_gone(Gone::Closed);
        assert!(!leaves(&world), "{again}");
        assert_eq!(
            s.handle(Request::Hold, true, again).response,
            Response::Held
        );
        s.tick(again);
        assert!(!leaves(&world), "{again}");
    }
}

/// What cannot be read lifts no block that is there, and begins none that is not.
#[test]
fn an_unreadable_message_keeps_a_block_whatever_the_setting() {
    for gone in [Hold, Restore] {
        let world = World::new();
        let mut s = blocked_by_its_agent(&world, gone);
        s.agent_gone(Gone::Unreadable);
        s.tick(ASKED + DAY);
        assert!(!leaves(&world), "{gone:?}");
    }
    for (gone, opens) in [(Hold, false), (Restore, true)] {
        let world = World::new();
        let mut s = start(&world, 900);
        drop(s.handle(plan_request(gone, false), true, 900));
        s.agent_gone(Gone::Unreadable);
        assert_eq!(leaves(&world), opens, "{gone:?}: from a tunnel that was up");
    }
}

#[test]
fn once_it_is_turned_off_the_agents_word_finds_nothing() {
    let world = World::new();
    let mut s = blocked_by_its_agent(&world, Hold);
    s.handle(Request::Stop, false, ASKED);
    for word in [Request::Hold, Request::Alive] {
        let nothing = Response::Refused(Refusal::NothingToHold);
        assert_eq!(s.handle(word, true, ASKED).response, nothing);
        assert!(leaves(&world));
    }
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
        s.tick(ASKED + DAY);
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
    let first = s.handle(Request::Hold, true, ASKED).response;
    assert!(matches!(first, Response::Refused(_)), "{first:?}");
    let again = s.handle(Request::Hold, true, ASKED + 1).response;
    assert!(matches!(again, Response::Refused(_)), "never said twice");
    *world.fail_on.borrow_mut() = None;
    s.tick(ASKED + 60);
    assert!(world.machine.borrow().devices.is_empty(), "finished");
    s.tick(ASKED + DAY);
    assert!(!leaves(&world));
    assert_eq!(
        s.handle(Request::Hold, true, ASKED + DAY).response,
        Response::Held
    );
}
