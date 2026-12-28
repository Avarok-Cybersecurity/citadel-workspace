//! A held session's life around its resumes: the grace, its end, and a path that never confirms.

use super::admission::{FirstUnknown, ResumeHolds, ResumeKey};
use super::admission_fixture::{admit, frame, held, link, Keys, FREEZE, KEY, RATE, T0};
use super::wire::{ResumeRefusal, ResumeSigScheme};
use crate::proto::link::Millis;
use crate::proto::session_resume::ResumeToken;
use std::time::Duration;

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

/// A key registered after a drop came over a live path: the drop a v2 reattach healed while the
/// session had no key runs no grace. Control: keep `dropped_at` at registration, and the resume
/// a grace after that old drop is refused `GraceExpired`.
#[test]
fn a_key_registered_after_a_drop_ends_its_grace() {
    let token = ResumeToken::generate();
    let mut holds = ResumeHolds::new(Duration::from_secs(300), RATE, FREEZE);
    holds.issue(KEY, token, link(0), 10, T0, FirstUnknown::Theft);
    holds.dropped(&KEY, &token, T0);
    let key = ResumeKey {
        scheme: ResumeSigScheme::FnDsa512Pornin03,
        verifying: vec![1],
    };
    assert!(holds.register_key(&KEY, &token, key));
    let late = Millis(T0.0 + 300_000);
    let admitted = holds.admit(
        &frame(0, 1, 10),
        late,
        &mut Keys::over(link(0)),
        super::admission_fixture::prepare(1),
    );
    assert_eq!(admitted, Ok(0));
}
