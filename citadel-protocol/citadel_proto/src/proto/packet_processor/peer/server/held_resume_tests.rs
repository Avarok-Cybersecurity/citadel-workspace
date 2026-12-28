use super::*;
use embedded_semver::prelude::*;

fn version(patch: usize) -> Option<u32> {
    Some(Semver::new(0, 12, patch).to_u32().unwrap())
}

/// The line, and the release before it.
fn since() -> Option<u32> {
    let (major, minor, patch) = PEER_RESUME_SAFE_SINCE;
    Some(
        Semver::new(major as usize, minor as usize, patch as usize)
            .to_u32()
            .unwrap(),
    )
}

fn before() -> Option<u32> {
    version(PEER_RESUME_SAFE_SINCE.2 as usize - 1)
}

fn unvouched(presenter: Option<u32>, contact: Option<u32>) -> Presented {
    Presented {
        presenter,
        contact,
        told: Told::No,
    }
}

fn device(n: u64) -> SessionKey {
    let mut device = [0; 16];
    device[..8].copy_from_slice(&n.to_le_bytes());
    SessionKey::new(n, device)
}

#[test]
fn a_resume_for_a_session_told_to_hold_is_routed_whatever_the_versions() {
    for (presenter, contact) in [(before(), before()), (before(), since()), (None, None)] {
        let presented = Presented {
            told: Told::Yes,
            ..unvouched(presenter, contact)
        };
        assert_eq!(judge(HeldResumes::Vouched, presented), Verdict::Route);
    }
}

#[test]
fn an_unvouched_resume_is_refused_when_either_end_is_from_before_the_line() {
    for (presenter, contact) in [
        (before(), before()),
        (before(), since()),
        (since(), before()),
        (None, since()),
        (since(), None),
    ] {
        assert_eq!(
            judge(HeldResumes::Vouched, unvouched(presenter, contact)),
            Verdict::Refuse,
            "{presenter:?} to {contact:?}"
        );
    }
}

#[test]
fn an_unvouched_resume_between_two_ends_from_the_line_on_is_routed() {
    let later = version(PEER_RESUME_SAFE_SINCE.2 as usize + 1);
    for (presenter, contact) in [(since(), since()), (since(), later), (later, since())] {
        assert_eq!(
            judge(HeldResumes::Vouched, unvouched(presenter, contact)),
            Verdict::Route
        );
    }
}

#[test]
fn a_server_that_recorded_only_part_of_what_it_told_a_session_routes() {
    let presented = Presented {
        told: Told::Unknown,
        ..unvouched(before(), before())
    };
    assert_eq!(judge(HeldResumes::Vouched, presented), Verdict::Route);
}

#[test]
fn a_server_set_to_route_every_resume_refuses_none() {
    for told in [Told::No, Told::Unknown, Told::Yes] {
        let presented = Presented {
            told,
            ..unvouched(before(), None)
        };
        assert_eq!(judge(HeldResumes::Always, presented), Verdict::Route);
    }
}

#[test]
fn a_session_is_told_once_per_notice_until_the_pair_settles() {
    let mut told = ToldToHold::default();
    assert_eq!(told.told(device(1)), Told::No);
    told.tell(device(1));
    assert_eq!(told.told(device(1)), Told::Yes);
    assert_eq!(told.told(device(2)), Told::No);
    told.settle(device(1));
    assert_eq!(told.told(device(1)), Told::No);
}

#[test]
fn past_its_bound_a_session_keeps_what_it_has_and_the_rest_is_unknown() {
    let mut told = ToldToHold::default();
    for n in 0..ToldToHold::MAX as u64 {
        told.tell(device(n));
    }
    assert_eq!(told.told(device(ToldToHold::MAX as u64)), Told::No);
    told.tell(device(ToldToHold::MAX as u64));
    assert_eq!(told.told(device(ToldToHold::MAX as u64)), Told::Unknown);
    assert_eq!(told.told(device(0)), Told::Yes);
    told.tell(device(0));
    assert_eq!(told.devices.len(), ToldToHold::MAX);
}

#[test]
fn a_notice_vouches_only_for_the_session_the_route_was_made_with() {
    let (made_with, later) = (1, 2);
    assert!(reached_the_holder(true, Some(made_with), made_with));
    assert!(!reached_the_holder(true, Some(made_with), later));
    assert!(!reached_the_holder(true, None, made_with));
    assert!(!reached_the_holder(false, Some(made_with), made_with));
}
