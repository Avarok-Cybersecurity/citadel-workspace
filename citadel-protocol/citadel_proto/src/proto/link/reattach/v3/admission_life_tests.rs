//! A held session's life around its resumes: the grace, its end, and a path that never confirms.

use super::admission_fixture::{admit, frame, held, link, Keys, KEY, RATE, T0};
use super::wire::ResumeRefusal;
use crate::proto::link::Millis;

#[test]
fn a_dropped_session_is_resumable_only_within_its_grace() {
    let (mut holds, token) = held(RATE);
    holds.dropped(&KEY, &token, T0);
    let late = Millis(T0.0 + 300_000);
    let refused = holds.admit(
        &frame(0, 1, 10),
        late,
        &mut Keys::over(link(0)),
        |_, _| unreachable!(),
    );
    assert_eq!(refused, Err(ResumeRefusal::GraceExpired));
    assert_eq!(holds.current(&KEY), None);
}

#[test]
fn an_ended_session_is_not_held() {
    let (mut holds, token) = held(RATE);
    holds.release(&KEY, &token);
    assert_eq!(
        admit(&mut holds, &frame(0, 1, 10), &mut Keys::over(link(0))),
        Err(ResumeRefusal::NotHeld)
    );
}

#[test]
fn a_path_that_never_confirms_consumes_nothing() {
    let (mut holds, _) = held(RATE);
    assert_eq!(
        admit(&mut holds, &frame(0, 1, 10), &mut Keys::over(link(0))),
        Ok(0)
    );
    holds.abandon(&KEY, 1);
    assert_eq!(holds.commit(&KEY, 1, &[1; 32]), None);
    assert_eq!(holds.current(&KEY), Some(0));
    assert_eq!(
        admit(&mut holds, &frame(0, 2, 10), &mut Keys::over(link(0))),
        Ok(0)
    );
}
