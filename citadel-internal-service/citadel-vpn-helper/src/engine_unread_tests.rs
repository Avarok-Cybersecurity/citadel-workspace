//! A saved state the helper cannot read: what blocks stays for its bounded time, a person can turn
//! it off before, and nothing new is applied meanwhile.

use citadel_vpn::OnAgentGone::Hold;
use citadel_vpn_helper_client::wire::{
    Refusal, Request, Response, Stuck, Why, HELPER_PROTOCOL, KILL_SWITCH_HOLD_SECS,
};

use crate::fake::World;
use crate::service_block_tests::{blocked_by_its_agent, leaves, plan_request, start, S};

const FOUND: u64 = 10_000;
const LIMIT: u64 = KILL_SWITCH_HOLD_SECS as u64;

/// A machine that is blocked, and a helper that started over a journal it cannot read.
fn unread() -> (World, S) {
    let world = World::new();
    drop(blocked_by_its_agent(&world, Hold));
    *world.journal.borrow_mut() = Some(b"not a journal".to_vec());
    let s = start(&world, FOUND);
    (world, s)
}

#[test]
fn the_block_stays_for_ten_minutes_and_no_longer_also_over_restarts() {
    let (world, mut s) = unread();
    assert!(!s.tick(FOUND + LIMIT - 1));
    assert!(!leaves(&world));
    assert!(s.tick(FOUND + LIMIT) && leaves(&world));
    assert_eq!(s.engine.stuck(), None);
    let ended = s.untold(None, FOUND + LIMIT).unwrap();
    assert_eq!((ended.tunnel, ended.why), (7, Why::Unread));
    assert!(world.journal.borrow().is_none());

    let (world, s) = unread();
    drop(s);
    let mut s = start(&world, FOUND + LIMIT - 5);
    assert!(!leaves(&world));
    s.tick(FOUND + LIMIT);
    assert!(leaves(&world), "the restart did not begin the time again");
}

#[test]
fn it_says_so_applies_nothing_and_a_person_can_turn_it_off() {
    let (world, mut s) = unread();
    let at = Stuck::Journal;
    let hello = Request::Hello {
        protocol: HELPER_PROTOCOL,
    };
    let greeting = s.handle(hello, false, FOUND + 1).response;
    assert_eq!(greeting, Response::RecoveryFailed { at });
    let refused = s.handle(plan_request(Hold, false), true, FOUND + 2);
    assert_eq!(
        refused.response,
        Response::Refused(Refusal::RecoveryFailed { at })
    );
    drop(refused);
    assert!(!leaves(&world));
    let off = s.handle(Request::Stop, false, FOUND + 3).response;
    assert_eq!(off, Response::Stopped);
    assert!(leaves(&world) && world.journal.borrow().is_none());
    let up = s.handle(plan_request(Hold, false), true, FOUND + 4);
    assert!(matches!(up.response, Response::Applied { .. }));
}

/// An "off" that could not finish does not go back to waiting.
#[test]
fn a_turn_off_that_fails_is_finished_at_the_next_try() {
    let (world, mut s) = unread();
    *world.fail_on.borrow_mut() = Some("remove_rules");
    let failed = s.handle(Request::Stop, false, FOUND + 1).response;
    let at = Stuck::Rules;
    assert_eq!(failed, Response::Refused(Refusal::RecoveryFailed { at }));
    *world.fail_on.borrow_mut() = None;
    s.tick(FOUND + 2);
    assert!(leaves(&world));
}
