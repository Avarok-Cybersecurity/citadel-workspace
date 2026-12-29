//! Whose tunnel it is: the person who turned it on turns it off, or root, and nobody else.

use citadel_vpn::OnAgentGone::Hold;
use citadel_vpn_helper_client::wire::{Refusal, Request, Response, Why, HELPER_PROTOCOL};

use crate::fake::World;
use crate::service_block_tests::{leaves, plan_request, start, ASKED, S};
use crate::service_time::Gone;

const PERSON: Option<u32> = Some(1000);
const ANOTHER: Option<u32> = Some(1001);
const ROOT: Option<u32> = Some(0);

/// `PERSON`'s block, its agent connected.
fn blocked(world: &World) -> S {
    let mut s = start(world, 900);
    s.asked_by(PERSON);
    drop(s.handle(plan_request(Hold, false), true, 900));
    s.handle(Request::Hold, true, 900);
    assert!(!leaves(world));
    s
}

fn why(s: &mut S, person: Option<u32>) -> Option<Why> {
    s.untold(person, ASKED).map(|ended| ended.why)
}

#[test]
fn another_person_turns_nothing_off_and_replaces_nothing() {
    let world = World::new();
    let mut s = blocked(&world);
    let before = world.machine.borrow().clone();
    for request in [Request::Stop, plan_request(Hold, true), Request::Hold] {
        s.asked_by(ANOTHER);
        let answer = s.handle(request, true, ASKED);
        assert_eq!(answer.response, Response::Refused(Refusal::AnotherPersons));
    }
    assert_eq!(*world.machine.borrow(), before);
    for person in [PERSON, ROOT] {
        let world = World::new();
        let mut s = blocked(&world);
        s.asked_by(person);
        let answer = s.handle(Request::Stop, false, ASKED).response;
        assert_eq!(answer, Response::Stopped, "{person:?}");
        assert!(leaves(&world));
    }
}

/// Also when the saved state cannot be read: whose it is is remembered beside it.
#[test]
fn a_journal_that_cannot_be_read_does_not_make_it_anybodys() {
    let world = World::new();
    drop(blocked(&world));
    *world.journal.borrow_mut() = Some(b"not a journal".to_vec());
    let mut s = start(&world, ASKED);
    for (person, off) in [(ANOTHER, false), (PERSON, true)] {
        s.asked_by(person);
        let answer = s.handle(Request::Stop, false, ASKED).response;
        assert_eq!(answer == Response::Stopped, off, "{answer:?}");
        assert_eq!(leaves(&world), off);
    }
}

#[test]
fn a_turn_off_outside_the_agent_is_told_to_its_own_person_until_it_is_allowed_on() {
    let world = World::new();
    let mut s = blocked(&world);
    s.agent_gone(Gone::Closed);
    s.handle(Request::Stop, false, ASKED);
    assert_eq!(why(&mut s, ANOTHER), None);
    assert_eq!(why(&mut s, PERSON), Some(Why::TurnedOff));
    let hello = Request::Hello {
        protocol: HELPER_PROTOCOL,
    };
    let greeting = s.handle(hello, false, ASKED).response;
    let Response::Welcome { ended, .. } = greeting else {
        panic!("{greeting:?}");
    };
    assert_eq!(ended.map(|e| e.why), Some(Why::TurnedOff));

    s.asked_by(ANOTHER);
    s.handle(Request::AllowOn, false, ASKED);
    assert_eq!(why(&mut s, PERSON), Some(Why::TurnedOff));
    s.asked_by(PERSON);
    s.handle(Request::AllowOn, false, ASKED);
    assert_eq!(why(&mut s, PERSON), None);
    assert!(leaves(&world), "nothing was started");
}

#[test]
fn the_agents_own_stop_and_a_new_tunnel_leave_nothing_to_tell() {
    let world = World::new();
    let mut s = blocked(&world);
    s.handle(Request::Stop, true, ASKED);
    assert_eq!(why(&mut s, PERSON), None, "a pause, say");
    // Nothing is in force, and the agent would turn it on again when the pause is over.
    for (person, want) in [(ANOTHER, None), (PERSON, Some(Why::TurnedOff))] {
        s.asked_by(person);
        let answer = s.handle(Request::Stop, false, ASKED).response;
        assert_eq!(answer, Response::Stopped);
        assert_eq!(why(&mut s, PERSON), want, "{person:?}");
    }

    let world = World::new();
    let mut s = blocked(&world);
    s.handle(Request::Stop, false, ASKED);
    drop(s.handle(plan_request(Hold, false), true, ASKED));
    assert_eq!(why(&mut s, PERSON), None);
}

/// Two people use the VPN on one computer: the end of one's tunnel is not lost with the other's.
#[test]
fn each_person_is_told_of_their_own_last_end() {
    let world = World::new();
    let mut s = blocked(&world);
    s.asked_by(PERSON);
    s.handle(Request::Stop, false, ASKED);
    s.asked_by(ANOTHER);
    drop(s.handle(plan_request(Hold, false), true, ASKED));
    s.agent_gone(Gone::Closed);
    s.asked_by(ANOTHER);
    s.handle(Request::Stop, false, ASKED);
    assert!(leaves(&world));
    drop(s);
    let mut s = start(&world, ASKED);
    assert_eq!(why(&mut s, PERSON), Some(Why::TurnedOff));
    assert_eq!(why(&mut s, ANOTHER), Some(Why::TurnedOff));

    // What one of them was told, or turns on again, takes nothing from the other.
    s.asked_by(ANOTHER);
    s.handle(Request::EndHeard { tunnel: 7 }, true, ASKED);
    assert_eq!(why(&mut s, ANOTHER), None);
    assert_eq!(why(&mut s, PERSON), Some(Why::TurnedOff));
    for (person, left) in [(ROOT, Some(Why::TurnedOff)), (PERSON, None)] {
        s.asked_by(person);
        drop(s.handle(plan_request(Hold, false), true, ASKED));
        assert_eq!(why(&mut s, PERSON), left, "{person:?} turned it on");
        s.asked_by(ROOT);
        s.handle(Request::Stop, true, ASKED);
    }
}
