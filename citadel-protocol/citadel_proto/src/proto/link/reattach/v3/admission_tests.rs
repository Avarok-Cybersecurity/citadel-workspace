//! Single use, consume on commit, rotation and theft (TESTS.md B), pure.

use super::admission_fixture::*;
use super::wire::*;

#[test]
fn a_committed_challenge_cannot_be_used_twice() {
    let (mut holds, _) = held(RATE);
    let _ = resume_and_commit(&mut holds, 0, 1);
    assert_eq!(
        admit(&mut holds, &frame(1, 2, 10), &mut Keys::over(link(1))),
        Ok(1)
    );
    assert!(admit(&mut holds, &frame(0, 3, 10), &mut Keys::over(link(0))).is_err());
}

#[test]
fn a_new_proof_over_a_consumed_challenge_ends_the_session_as_theft() {
    let (mut holds, _) = held(RATE);
    let _ = resume_and_commit(&mut holds, 0, 1);
    let clone = frame(0, 1, 10);
    let clone = Resume {
        proof: vec![0xC1],
        ..clone
    };
    assert_eq!(
        admit(&mut holds, &clone, &mut Keys::over(link(0))),
        Err(ResumeRefusal::TheftSuspected)
    );
    assert_eq!(holds.current(&KEY), None, "the session's holds are gone");
}

#[test]
fn an_exact_replay_of_a_committed_resume_raises_no_alarm() {
    let (mut holds, _) = held(RATE);
    let committed = resume_and_commit(&mut holds, 0, 1);
    let replay = admit(&mut holds, &committed, &mut Keys::over(link(0)));
    assert_eq!(replay, Err(ResumeRefusal::StaleAttempt));
    assert_eq!(holds.current(&KEY), Some(1));
}

#[test]
fn a_lost_resumed_answer_does_not_look_like_theft() {
    let (mut holds, _) = held(RATE);
    assert_eq!(
        admit(&mut holds, &frame(0, 1, 10), &mut Keys::over(link(0))),
        Ok(0)
    );
    assert_eq!(
        admit(&mut holds, &frame(0, 2, 10), &mut Keys::over(link(0))),
        Ok(0)
    );
    assert_eq!(holds.commit(&KEY, 2, &[2; 32]), Some(1));
}

#[test]
fn the_challenge_rotates_on_every_rekey() {
    let (mut holds, token) = held(RATE);
    for n in 1..=3u64 {
        assert_eq!(
            holds.rotate(&KEY, &token, (10, T0), |_, _| link(n as u8)),
            Some(n)
        );
        if n < 3 {
            holds.acknowledged(&KEY, &token, n, UNNAMED);
        }
    }
    let before_ack = admit(&mut holds, &frame(2, 1, 10), &mut Keys::over(link(2)));
    assert_eq!(
        before_ack,
        Ok(2),
        "the previous link holds until its successor is acknowledged"
    );
    holds.acknowledged(&KEY, &token, 3, UNNAMED);
    let after_ack = admit(&mut holds, &frame(2, 2, 10), &mut Keys::over(link(2)));
    assert_eq!(after_ack, Err(ResumeRefusal::TheftSuspected));
}

#[test]
fn no_link_is_issued_while_its_predecessor_is_unacknowledged() {
    let (mut holds, token) = held(RATE);
    assert_eq!(
        holds.rotate(&KEY, &token, (10, T0), |_, _| link(1)),
        Some(1)
    );
    assert_eq!(holds.rotate(&KEY, &token, (10, T0), |_, _| link(2)), None);
    let behind = admit(&mut holds, &frame(0, 1, 10), &mut Keys::over(link(0)));
    assert_eq!(
        behind,
        Ok(0),
        "a client that missed the rotation still resumes"
    );
}

#[test]
fn a_rotation_derives_the_next_link_from_the_current_one() {
    let (mut holds, token) = held(RATE);
    let mut seen = None;
    let _ = holds.rotate(&KEY, &token, (10, T0), |n, c| {
        seen = Some((n, *c));
        link(1)
    });
    assert_eq!(seen.map(|(n, c)| (n, c.0)), Some((1, link(0).0)));
}

#[test]
fn two_racing_resumes_commit_once() {
    let (mut holds, _) = held(RATE);
    assert_eq!(
        admit(&mut holds, &frame(0, 1, 10), &mut Keys::over(link(0))),
        Ok(0)
    );
    assert_eq!(
        admit(&mut holds, &frame(0, 2, 10), &mut Keys::over(link(0))),
        Ok(0)
    );
    assert_eq!(
        holds.commit(&KEY, 1, &[1; 32]),
        None,
        "the later attempt replaced it"
    );
    assert_eq!(holds.commit(&KEY, 2, &[2; 32]), Some(1));
    assert_eq!(holds.commit(&KEY, 2, &[2; 32]), None);
}

#[test]
fn a_challenge_two_links_back_is_refused_as_theft() {
    let (mut holds, token) = held(RATE);
    let _ = resume_and_commit(&mut holds, 0, 1);
    assert_eq!(
        holds.rotate(&KEY, &token, (10, T0), |_, _| link(2)),
        Some(2)
    );
    holds.acknowledged(&KEY, &token, 2, UNNAMED);
    let reuse = admit(&mut holds, &frame(0, 5, 10), &mut Keys::over(link(0)));
    assert_eq!(reuse, Err(ResumeRefusal::TheftSuspected));
}

#[test]
fn a_proof_naming_an_unopened_old_index_is_a_plain_refusal() {
    let (mut holds, _) = held(RATE);
    let _ = resume_and_commit(&mut holds, 0, 1);
    let mut junk = Keys::junk();
    assert_eq!(
        admit(&mut holds, &frame(0, 9, 10), &mut junk),
        Err(ResumeRefusal::UnknownEpoch)
    );
    assert_eq!((holds.current(&KEY), junk.verified), (Some(1), 0));
}
