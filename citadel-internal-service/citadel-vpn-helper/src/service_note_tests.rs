//! The note that a person turned the VPN off, and whether it is on disk: one that is not is gone when
//! the computer restarts.

use std::num::NonZeroU64;

use citadel_vpn::OnAgentGone::Hold;
use citadel_vpn_helper_client::wire::{Ended, Refusal, Request, Response, Why};

use crate::engine::Engine;
use crate::fake::{FakeOs, World};
use crate::os::journal_file::FileJournal;
use crate::service::Service;
use crate::service_block_tests::{leaves, plan_request, start, ASKED, BACK, S};

const PERSON: Option<u32> = Some(1000);
const ANOTHER: Option<u32> = Some(1001);
/// The number `test_plan::apply` gives its tunnel.
const TUNNEL: u64 = 7;
const KEPT: Response = Response::Kept { on_disk: true };
const NOT_ON_DISK: Response = Response::Kept { on_disk: false };

fn asks(s: &mut S, person: Option<u32>, request: Request) -> Response {
    s.asked_by(person);
    s.handle(request, false, ASKED).response
}

/// `PERSON`'s block.
fn blocked(world: &World) -> S {
    let mut s = start(world, 900);
    s.asked_by(PERSON);
    drop(s.handle(plan_request(Hold, false), true, 900));
    s.handle(BACK, true, 900);
    assert!(!leaves(world));
    s
}

fn off(tunnel: u64, on_disk: bool) -> Option<Ended> {
    Some(Ended {
        tunnel,
        why: Why::TurnedOff,
        secs_ago: 0,
        on_disk,
    })
}

fn failing(world: &World, what: Option<&'static str>) {
    *world.fail_on.borrow_mut() = what;
}

#[test]
fn a_turn_off_that_cannot_be_written_is_off_and_told_as_not_on_disk() {
    let world = World::new();
    let mut s = blocked(&world);
    failing(&world, Some("keep"));
    assert_eq!(asks(&mut s, PERSON, Request::Stop), Response::Stopped);
    assert!(leaves(&world));
    assert_eq!(s.untold(PERSON, ASKED), off(TUNNEL, false));
    assert_eq!(asks(&mut s, PERSON, Request::KeepOff), NOT_ON_DISK);
    let mut restarted = start(&world, ASKED);
    assert_eq!(
        restarted.untold(PERSON, ASKED),
        None,
        "what a restart loses"
    );
}

/// Each of these tries the write again, and a restart then still knows it.
#[test]
fn once_it_is_written_the_next_answer_says_so() {
    let again: [fn(&mut S); 3] = [
        |s| assert_eq!(s.untold(PERSON, ASKED), off(TUNNEL, true)),
        |s| assert_eq!(asks(s, PERSON, Request::KeepOff), KEPT),
        |s| assert!(!s.tick(ASKED)),
    ];
    for try_again in again {
        let world = World::new();
        let mut s = blocked(&world);
        failing(&world, Some("keep"));
        asks(&mut s, PERSON, Request::Stop);
        failing(&world, None);
        try_again(&mut s);
        let mut restarted = start(&world, ASKED);
        assert_eq!(restarted.untold(PERSON, ASKED), off(TUNNEL, true));
    }
}

/// The agent's own stop leaves no note: it saves that itself, and asks for one when it cannot.
#[test]
fn a_note_is_kept_after_the_agents_own_stop_and_forgotten_once_heard() {
    let world = World::new();
    let mut s = blocked(&world);
    s.handle(Request::Stop, true, ASKED);
    assert_eq!(s.untold(PERSON, ASKED), None);
    assert_eq!(asks(&mut s, PERSON, Request::KeepOff), KEPT);
    assert_eq!(asks(&mut s, PERSON, Request::KeepOff), KEPT);
    assert_eq!(s.untold(ANOTHER, ASKED), None);
    let mut restarted = start(&world, ASKED);
    assert_eq!(restarted.untold(PERSON, ASKED), off(TUNNEL, true));

    s.asked_by(PERSON);
    s.handle(Request::EndHeard { tunnel: TUNNEL }, true, ASKED);
    assert_eq!(s.untold(PERSON, ASKED), None);
    let mut restarted = start(&world, ASKED);
    assert_eq!(restarted.untold(PERSON, ASKED), None, "also on disk");
}

#[test]
fn a_person_with_no_tunnel_before_gets_a_note_with_no_number() {
    let world = World::new();
    let mut s = start(&world, 900);
    assert_eq!(asks(&mut s, PERSON, Request::KeepOff), KEPT);
    assert_eq!(s.untold(PERSON, ASKED), off(0, true));
    s.handle(Request::EndHeard { tunnel: 0 }, true, ASKED);
    assert_eq!(s.untold(PERSON, ASKED), None);
}

#[test]
fn it_is_refused_while_the_askers_own_is_in_force_and_ends_nothing() {
    let world = World::new();
    let mut s = blocked(&world);
    let answer = asks(&mut s, PERSON, Request::KeepOff);
    assert_eq!(answer, Response::Refused(Refusal::StillOn));
    assert_eq!(s.untold(PERSON, ASKED), None);
    assert_eq!(asks(&mut s, ANOTHER, Request::KeepOff), KEPT);
    assert_eq!(
        s.untold(ANOTHER, ASKED),
        off(0, true),
        "not the other's number"
    );
    assert_eq!(s.untold(PERSON, ASKED), None);
    assert!(!leaves(&world));
}

#[test]
fn it_is_kept_while_what_was_turned_off_is_still_being_put_back() {
    let world = World::new();
    let mut s = blocked(&world);
    failing(&world, Some("clear"));
    s.handle(Request::Stop, true, ASKED);
    assert!(s.engine.stuck().is_some() && leaves(&world));
    assert_eq!(asks(&mut s, PERSON, Request::KeepOff), KEPT);
}

/// The real file, in a directory that takes no new file. Root may write there all the same.
#[cfg(unix)]
#[test]
fn in_a_directory_that_cannot_be_written_it_is_not_on_disk() {
    use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
    if nix::unistd::geteuid().is_root() {
        return;
    }
    let dir = std::env::temp_dir().join(format!("vpn-helper-note-{}", std::process::id()));
    std::fs::DirBuilder::new().mode(0o700).create(&dir).unwrap();
    let may = |mode| std::fs::set_permissions(&dir, PermissionsExt::from_mode(mode)).unwrap();
    let world = World::new();
    let begin = || {
        let engine = Engine::new(FakeOs::new(&world), FileJournal::open(&dir).unwrap());
        let mut s = Service::start(engine, NonZeroU64::new(30).unwrap(), ASKED);
        s.asked_by(PERSON);
        s
    };
    let mut s = begin();
    may(0o500);
    let answer = s.handle(Request::Stop, false, ASKED).response;
    assert_eq!(answer, Response::Stopped);
    for (mode, want) in [(0o500, NOT_ON_DISK), (0o700, KEPT)] {
        may(mode);
        assert_eq!(s.handle(Request::KeepOff, false, ASKED).response, want);
        let known = begin().untold(PERSON, ASKED);
        assert_eq!(known.is_some(), want == KEPT, "after a restart");
    }
    std::fs::remove_dir_all(&dir).unwrap();
}
