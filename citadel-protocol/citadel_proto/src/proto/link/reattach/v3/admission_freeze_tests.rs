//! The chain's freeze during a Migrate (SWAP.md §2, "The freeze"). A Migrate's old path is alive,
//! so a rekey can land between the client reading its link and the server committing the
//! resume: rotating then would wipe the admitted resume, or retire the link it answers and make
//! an honest client a thief. Only an admitted Migrate freezes, for at most its seal deadline, and
//! a rekey held meanwhile moves the chain as soon as the freeze ends.

use super::admission_fixture::*;
use super::wire::*;
use crate::proto::link::Millis;

fn migrate_admitted(holds: &mut super::admission::ResumeHolds) {
    assert_eq!(
        admit(holds, &frame(0, 1, 10), &mut Keys::over(link(0))),
        Ok(0)
    );
}

#[test]
fn a_rekey_during_an_admitted_migrate_is_held_and_keeps_it() {
    let (mut holds, token) = held(RATE);
    migrate_admitted(&mut holds);
    assert_eq!(holds.rotate(&KEY, &token, (10, T0), |_, _| link(9)), None);
    assert_eq!(
        holds.commit(&KEY, 1, &[1; 32]),
        Some(1),
        "the rekey dropped the migrate"
    );
    assert!(
        holds.take_held_rotation(&KEY),
        "the held rekey was forgotten"
    );
    assert!(
        !holds.take_held_rotation(&KEY),
        "a held rekey is taken once"
    );
    assert_eq!(
        holds.rotate(&KEY, &token, (10, T0), |_, _| link(2)),
        Some(2)
    );
}

#[test]
fn an_abandoned_migrate_releases_its_held_rekey() {
    let (mut holds, token) = held(RATE);
    migrate_admitted(&mut holds);
    assert_eq!(holds.rotate(&KEY, &token, (10, T0), |_, _| link(9)), None);
    holds.abandon(&KEY, 1);
    assert!(holds.take_held_rotation(&KEY));
    assert_eq!(
        holds.rotate(&KEY, &token, (10, T0), |_, _| link(1)),
        Some(1)
    );
}

#[test]
fn the_freeze_ends_at_the_seal_deadline() {
    let (mut holds, token) = held(RATE);
    migrate_admitted(&mut holds);
    let just_before = Millis(T0.0 + FREEZE.as_millis() as u64 - 1);
    assert_eq!(
        holds.rotate(&KEY, &token, (10, just_before), |_, _| link(9)),
        None
    );
    let deadline = Millis(T0.0 + FREEZE.as_millis() as u64);
    assert_eq!(
        holds.rotate(&KEY, &token, (10, deadline), |_, _| link(1)),
        Some(1)
    );
    assert!(
        !holds.take_held_rotation(&KEY),
        "the rotation that ran still counts as held"
    );
    assert_eq!(
        holds.commit(&KEY, 1, &[1; 32]),
        None,
        "a migrate past its deadline committed"
    );
}

#[test]
fn an_unverified_request_freezes_nothing() {
    let (mut holds, token) = held(RATE);
    let mut junk = Keys::junk();
    assert_eq!(
        admit(&mut holds, &frame(0, 1, 10), &mut junk),
        Err(ResumeRefusal::ProofInvalid)
    );
    assert_eq!(
        holds.rotate(&KEY, &token, (10, T0), |_, _| link(1)),
        Some(1)
    );
}

#[test]
fn a_redial_freezes_nothing() {
    let (mut holds, token) = held(RATE);
    let mut redial = frame(0, 1, 10);
    redial.binding.mode = ResumeMode::Redial;
    assert_eq!(admit(&mut holds, &redial, &mut Keys::over(link(0))), Ok(0));
    assert_eq!(
        holds.rotate(&KEY, &token, (10, T0), |_, _| link(1)),
        Some(1)
    );
}

#[test]
fn migrates_share_the_sessions_resume_rate() {
    let (mut holds, _) = held(RATE);
    let answered: Vec<_> = (1..=12)
        .map(|attempt| admit(&mut holds, &frame(0, attempt, 10), &mut Keys::over(link(0))))
        .collect();
    assert!(answered[..8].iter().all(|r| *r == Ok(0)));
    assert!(answered[8..]
        .iter()
        .all(|r| *r == Err(ResumeRefusal::RateLimited)));
}
