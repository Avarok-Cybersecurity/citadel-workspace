//! A client that signed in before it could name the resumes it gave up on: its first unknown
//! proof over a consumed link is refused once in its session's life, pure.

use super::admission::{FirstUnknown, ResumeTally};
use super::admission_fixture::*;
use super::admission_given_up_tests::{commits_naming, late, STALE, THEFT};
use super::wire::*;

/// A client from before the release names nothing. Its first unknown proof over a consumed link
/// is refused and counted; the session is held.
#[test]
fn a_client_that_names_nothing_is_refused_once_without_its_session_ending() {
    let (mut holds, _) = held_as(RATE, FirstUnknown::Warning);
    let given_up = frame(0, 1, 10);
    commits_naming(&mut holds, 0, 2, &[]);
    assert_eq!(late(&mut holds, &given_up), STALE);
    assert_eq!(holds.current(&KEY), Some(1));
    assert_eq!(late(&mut holds, &given_up), STALE, "the same frame again");
    assert_eq!(
        holds.tally(),
        ResumeTally {
            warned: 1,
            excused: 1,
            evicted: 0
        }
    );
}

#[test]
fn a_second_unknown_resume_from_such_a_client_ends_its_session() {
    let (mut holds, _) = held_as(RATE, FirstUnknown::Warning);
    commits_naming(&mut holds, 0, 3, &[]);
    assert_eq!(late(&mut holds, &frame(0, 1, 10)), STALE);
    assert_eq!(late(&mut holds, &frame(0, 2, 10)), THEFT);
    assert_eq!(holds.current(&KEY), None);
}

/// Once in the session's whole life: a commit and a new link earn no second refusal.
#[test]
fn the_one_refusal_is_not_given_again_over_a_later_link() {
    let (mut holds, _) = held_as(RATE, FirstUnknown::Warning);
    commits_naming(&mut holds, 0, 2, &[]);
    assert_eq!(late(&mut holds, &frame(0, 1, 10)), STALE);
    commits_naming(&mut holds, 1, 4, &[]);
    assert_eq!(late(&mut holds, &frame(1, 3, 10)), THEFT);
    assert_eq!(holds.tally().warned, 1);
}

#[test]
fn a_proof_that_does_not_open_does_not_use_the_one_refusal() {
    let (mut holds, _) = held_as(RATE, FirstUnknown::Warning);
    commits_naming(&mut holds, 0, 2, &[]);
    let junk = admit(&mut holds, &frame(0, 1, 10), &mut Keys::junk());
    assert_eq!(junk, Err(ResumeRefusal::UnknownEpoch));
    assert_eq!(holds.tally().warned, 0);
    assert_eq!(late(&mut holds, &frame(0, 1, 10)), STALE, "it is still due");
}

#[test]
fn a_client_that_names_its_resumes_is_never_refused_that_way() {
    let (mut holds, _) = held_as(RATE, FirstUnknown::Theft);
    commits_naming(&mut holds, 0, 2, &[]);
    assert_eq!(late(&mut holds, &frame(0, 1, 10)), THEFT);
    assert_eq!(holds.tally().warned, 0);
}
