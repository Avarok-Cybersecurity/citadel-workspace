//! The resumes a client names as given up on, at the server's admission rule, pure. A named frame
//! that arrives after its link is consumed is refused as stale; every other valid proof over a
//! consumed link ends the session.

use super::admission::ResumeHolds;
use super::admission_fixture::*;
use super::excuses::MAX_GIVEN_UP_KEPT;
use super::frame::resume_digest;
use super::given_up::{GivenUp, MAX_GIVEN_UP};
use super::wire::*;
use std::time::Duration;

pub(super) const STALE: Result<u64, ResumeRefusal> = Err(ResumeRefusal::StaleAttempt);
pub(super) const THEFT: Result<u64, ResumeRefusal> = Err(ResumeRefusal::TheftSuspected);
const MINUTE: Duration = Duration::from_secs(60);

/// `f`, naming `given_up`.
pub(super) fn naming(mut f: Resume, given_up: &[&Resume]) -> Resume {
    for named in given_up {
        f.binding.given_up.push(resume_digest(named).unwrap());
    }
    f
}

/// A resume over link `epoch` that names `given_up`, admitted and committed.
pub(super) fn commits_naming(
    holds: &mut ResumeHolds,
    epoch: u64,
    attempt: u64,
    given_up: &[&Resume],
) {
    let f = naming(frame(epoch, attempt, 10), given_up);
    assert_eq!(
        admit(holds, &f, &mut Keys::over(link(epoch as u8))),
        Ok(epoch)
    );
    assert_eq!(
        holds.commit(&KEY, attempt, &[attempt as u8; 32]),
        Some(epoch + 1)
    );
}

pub(super) fn late(holds: &mut ResumeHolds, f: &Resume) -> Result<u64, ResumeRefusal> {
    admit(holds, f, &mut Keys::over(link(f.binding.epoch as u8)))
}

fn excused(holds: &ResumeHolds) -> u64 {
    holds.tally().excused
}

#[test]
fn a_named_resume_that_arrives_after_its_link_is_consumed_is_refused_as_stale() {
    let (mut holds, _) = held(RATE);
    let given_up = frame(0, 1, 10);
    commits_naming(&mut holds, 0, 2, &[&given_up]);
    assert_eq!(late(&mut holds, &given_up), STALE);
    assert_eq!(late(&mut holds, &given_up), STALE, "and again");
    assert_eq!(holds.current(&KEY), Some(1), "the session is held");
    assert_eq!(excused(&holds), 2);
    assert_eq!(holds.tally().warned, 0);
}

#[test]
fn a_resume_nobody_named_still_ends_the_session() {
    let (mut holds, _) = held(RATE);
    let given_up = frame(0, 1, 10);
    commits_naming(&mut holds, 0, 3, &[&given_up]);
    assert_eq!(late(&mut holds, &frame(0, 2, 10)), THEFT);
    assert_eq!(holds.current(&KEY), None, "the session's holds are gone");
    assert_eq!(excused(&holds), 0);
}

/// Whoever resumes first with the session's keys can name any digests. The device's own resume
/// holds a nonce nobody else has, so no list made before it names it.
#[test]
fn naming_digests_does_not_cover_a_frame_the_namer_never_saw() {
    let (mut holds, _) = held(RATE);
    let guessed = [&frame(0, 4, 10), &frame(0, 5, 10), &frame(0, 6, 10)];
    commits_naming(&mut holds, 0, 3, &guessed);
    let devices = Resume {
        proof: vec![0xD0],
        ..frame(0, 4, 10)
    };
    assert_eq!(late(&mut holds, &devices), THEFT);
}

#[test]
fn a_list_in_a_resume_that_never_commits_names_nothing() {
    let (mut holds, _) = held(RATE);
    let given_up = frame(0, 1, 10);
    let never_committed = naming(frame(0, 2, 10), &[&given_up]);
    assert_eq!(late(&mut holds, &never_committed), Ok(0));
    assert_eq!(holds.named(&KEY), Some(0), "nothing is known at admission");
    commits_naming(&mut holds, 0, 3, &[]);
    assert_eq!(holds.named(&KEY), Some(0));
    assert_eq!(late(&mut holds, &given_up), THEFT);
}

#[test]
fn an_abandoned_attempt_is_never_theft_whenever_it_arrives() {
    let given_up = frame(0, 1, 10);
    // First: admitted, then replaced by the attempt that names it.
    let (mut holds, _) = held(RATE);
    assert_eq!(late(&mut holds, &given_up), Ok(0));
    commits_naming(&mut holds, 0, 2, &[&given_up]);
    assert_eq!(holds.current(&KEY), Some(1));
    // Between the later attempt's admission and its commit: its number is behind.
    let (mut holds, _) = held(RATE);
    let later = naming(frame(0, 2, 10), &[&given_up]);
    assert_eq!(late(&mut holds, &later), Ok(0));
    assert_eq!(late(&mut holds, &given_up), STALE);
    assert_eq!(holds.commit(&KEY, 2, &[2; 32]), Some(1));
    // After the commit: it was named.
    assert_eq!(late(&mut holds, &given_up), STALE);
    assert_eq!(holds.current(&KEY), Some(1));
}

#[test]
fn a_links_acknowledgement_names_what_was_given_up_over_the_link_it_retires() {
    let (mut holds, token) = held(RATE);
    let given_up = frame(0, 1, 10);
    assert_eq!(
        holds.rotate(&KEY, &token, (10, T0), |_, _| link(1)),
        Some(1)
    );
    let mut named = GivenUp::default();
    named.push(resume_digest(&given_up).unwrap());
    holds.acknowledged(&KEY, &token, 1, (&named, 10));
    assert_eq!(late(&mut holds, &given_up), STALE);
    assert_eq!(holds.current(&KEY), Some(1));
    assert_eq!(excused(&holds), 1);
}

#[test]
fn an_acknowledgement_that_names_nothing_leaves_a_late_resume_as_theft() {
    let (mut holds, token) = held(RATE);
    let _ = holds.rotate(&KEY, &token, (10, T0), |_, _| link(1));
    holds.acknowledged(&KEY, &token, 1, UNNAMED);
    assert_eq!(late(&mut holds, &frame(0, 1, 10)), THEFT);
}

#[test]
fn an_acknowledgement_of_a_link_that_is_not_current_names_nothing() {
    let (mut holds, token) = held(RATE);
    let given_up = frame(0, 1, 10);
    let mut named = GivenUp::default();
    named.push(resume_digest(&given_up).unwrap());
    holds.acknowledged(&KEY, &token, 7, (&named, 10));
    assert_eq!(holds.named(&KEY), Some(0));
}

/// A frame stays known while the session holds the version it was sealed under. Once that
/// version is gone the frame is refused as outside the window before anything is looked up, so
/// it is dropped.
#[test]
fn a_named_resume_is_known_while_its_version_is_held_and_outside_the_window_after() {
    let (mut holds, _) = held(RATE);
    let given_up = frame(0, 1, 10);
    commits_naming(&mut holds, 0, 2, &[&given_up]);
    let mut keys = Keys::over(link(0));
    keys.latest = 12;
    assert_eq!(admit(&mut holds, &given_up, &mut keys), STALE);
    assert_eq!(holds.named(&KEY), Some(1));
    keys.oldest_held = 11;
    assert_eq!(
        admit(&mut holds, &given_up, &mut keys),
        Err(ResumeRefusal::OutsideWindow)
    );
    assert_eq!(holds.named(&KEY), Some(0), "it is kept no longer");
    assert_eq!(holds.current(&KEY), Some(1), "and the session is held");
}

#[test]
fn a_committed_resume_replayed_under_a_version_no_longer_held_is_outside_the_window() {
    let (mut holds, _) = held(RATE);
    let committed = resume_and_commit(&mut holds, 0, 1);
    let mut keys = Keys::over(link(0));
    keys.latest = 12;
    keys.oldest_held = 11;
    assert_eq!(
        admit(&mut holds, &committed, &mut keys),
        Err(ResumeRefusal::OutsideWindow)
    );
    assert_eq!(holds.current(&KEY), Some(1));
}

/// The set is bounded. Past the bound the oldest named frames go and are counted, and should one
/// arrive late the session ends.
#[test]
fn past_the_servers_bound_the_oldest_named_resume_is_theft_again() {
    let (mut holds, _) = held(RATE);
    let first = frame(0, 1, 10);
    let unseen = |i: u64| Resume {
        proof: (i as u16).to_be_bytes().to_vec(),
        ..frame(0, 1, 10)
    };
    let commits = (MAX_GIVEN_UP_KEPT / MAX_GIVEN_UP + 1) as u64;
    for epoch in 0..commits {
        let named: Vec<Resume> = (0..MAX_GIVEN_UP as u64)
            .map(|i| match (epoch, i) {
                (0, 0) => first.clone(),
                _ => unseen(epoch * MAX_GIVEN_UP as u64 + i),
            })
            .collect();
        let attempt = epoch + 2;
        let f = naming(frame(epoch, attempt, 10), &named.iter().collect::<Vec<_>>());
        let at = T0.after(MINUTE * epoch as u32);
        let mut keys = Keys::over(link(epoch as u8));
        assert_eq!(holds.admit(&f, at, &mut keys, prepare(attempt)), Ok(epoch));
        assert_eq!(
            holds.commit(&KEY, attempt, &[attempt as u8; 32]),
            Some(epoch + 1)
        );
    }
    assert_eq!(holds.named(&KEY), Some(MAX_GIVEN_UP_KEPT));
    let evicted = MAX_GIVEN_UP as u64;
    assert_eq!(
        holds.tally().evicted,
        evicted,
        "each one that went is counted"
    );
    let at = T0.after(MINUTE * commits as u32);
    let kept = unseen(evicted);
    let arrived = holds.admit(&kept, at, &mut Keys::over(link(0)), prepare(1));
    assert_eq!(arrived, STALE, "one still within the bound");
    let arrived = holds.admit(&first, at, &mut Keys::over(link(0)), prepare(1));
    assert_eq!(arrived, THEFT, "the oldest went");
}
