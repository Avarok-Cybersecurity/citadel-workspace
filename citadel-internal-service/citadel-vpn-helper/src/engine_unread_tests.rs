//! A saved state the helper cannot read: what blocks stays until a person turns it
//! off, and nothing new is applied meanwhile.

use citadel_vpn::OnAgentGone::Hold;
use citadel_vpn_helper_client::wire::{Refusal, Request, Response, Stuck, HELPER_PROTOCOL};

use crate::fake::World;
use crate::service_block_tests::{blocked_by_its_agent, leaves, plan_request, start, S};

const FOUND: u64 = 10_000;

/// A machine that is blocked, and a helper that started over a journal it cannot read.
fn unread() -> (World, S) {
    let world = World::new();
    drop(blocked_by_its_agent(&world, Hold));
    *world.journal.borrow_mut() = Some(b"not a journal".to_vec());
    let s = start(&world, FOUND);
    (world, s)
}

#[test]
fn the_block_stays_until_the_person_turns_it_off_also_over_restarts() {
    let (world, mut s) = unread();
    for later in [1, 600, 24 * 60 * 60] {
        s.tick(FOUND + later);
        assert!(!leaves(&world), "{later}s later");
        drop(s);
        s = start(&world, FOUND + later);
        assert!(!leaves(&world), "restarted {later}s later");
        assert_eq!(s.engine.stuck(), Some(Stuck::Journal));
    }
    assert_eq!(s.untold(None, FOUND), None, "nothing ended");
}

/// Its file was only out of reach. What it says is followed, but for an "off" asked meanwhile.
#[test]
fn a_state_that_can_be_read_again_is_followed_unless_it_was_turned_off_meanwhile() {
    for off in [false, true] {
        let world = World::new();
        drop(blocked_by_its_agent(&world, Hold));
        let saved = world.journal.replace(Some(b"not a journal".to_vec()));
        let mut s = start(&world, FOUND);
        *world.fail_on.borrow_mut() = Some("remove_rules");
        if off {
            s.handle(Request::Stop, false, FOUND + 1);
        }
        *world.fail_on.borrow_mut() = None;
        *world.journal.borrow_mut() = saved;
        s.tick(FOUND + 60);
        assert_eq!(s.engine.stuck(), None);
        assert_eq!(leaves(&world), off, "turned off: {off}");
    }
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
