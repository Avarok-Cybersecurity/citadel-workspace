//! The version window, the order of the checks, and the rate (TESTS.md C1, C2, D2 to D4, F7), pure.

use super::admission::ResumeKey;
use super::admission::{FirstUnknown, ResumeHolds};
use super::admission_fixture::*;
use super::bucket::ResumeRate;
use super::wire::*;
use crate::proto::link::Millis;
use crate::proto::session_resume::ResumeToken;
use std::time::Duration;

#[test]
fn a_proof_sealed_one_version_either_side_of_latest_opens() {
    let token = ResumeToken::generate();
    let mut holds = ResumeHolds::new(Duration::from_secs(300), RATE, FREEZE);
    holds.issue(KEY, token, link(0), 9, T0, FirstUnknown::Theft);
    let key = ResumeKey {
        scheme: ResumeSigScheme::FnDsa512Pornin03,
        verifying: vec![1],
    };
    assert!(holds.register_key(&KEY, &token, key));
    for (attempt, v) in [(1, 9), (2, 10), (3, 11)] {
        assert_eq!(
            admit(&mut holds, &frame(0, attempt, v), &mut Keys::over(link(0))),
            Ok(0),
            "v{v}"
        );
    }
}

#[test]
fn a_proof_two_versions_behind_is_refused() {
    let (mut holds, _) = held(RATE);
    for (attempt, v) in [(1, 8), (2, 12)] {
        let refused = admit(&mut holds, &frame(0, attempt, v), &mut Keys::over(link(0)));
        assert_eq!(
            refused,
            Err(ResumeRefusal::OutsideWindow),
            "v{v} with every version held"
        );
    }
}

#[test]
fn a_proof_without_the_session_signing_key_is_refused() {
    let (mut holds, _) = held(RATE);
    let mut forged = Keys {
        signed: false,
        ..Keys::over(link(0))
    };
    assert_eq!(
        admit(&mut holds, &frame(0, 1, 10), &mut forged),
        Err(ResumeRefusal::ProofInvalid)
    );
}

#[test]
fn junk_never_reaches_signature_verify() {
    let (mut holds, _) = held(ResumeRate {
        burst: 20_000,
        per: Duration::from_secs(60),
    });
    let mut junk = Keys::junk();
    for attempt in 1..=10_000 {
        assert!(admit(&mut holds, &frame(0, attempt, 10), &mut junk).is_err());
    }
    assert_eq!((junk.opened, junk.verified), (10_000, 0));
}

#[test]
fn a_session_with_no_resume_key_is_refused_as_a_scheme_mismatch() {
    let mut holds = ResumeHolds::new(Duration::from_secs(300), RATE, FREEZE);
    holds.issue(
        KEY,
        ResumeToken::generate(),
        link(0),
        10,
        T0,
        FirstUnknown::Theft,
    );
    let refused = admit(&mut holds, &frame(0, 1, 10), &mut Keys::over(link(0)));
    assert_eq!(refused, Err(ResumeRefusal::SchemeMismatch));
}

#[test]
fn resume_spam_is_rate_limited_and_never_ends_the_session() {
    let (mut holds, _) = held(RATE);
    let refusals: Vec<_> = (1..=20)
        .map(|attempt| admit(&mut holds, &frame(0, attempt, 10), &mut Keys::junk()))
        .collect();
    assert!(refusals[..8]
        .iter()
        .all(|r| *r == Err(ResumeRefusal::ProofInvalid)));
    assert!(refusals[8..]
        .iter()
        .all(|r| *r == Err(ResumeRefusal::RateLimited)));
    assert_eq!(holds.refusals(&KEY), Some(20));
    let a_minute_on = Millis(T0.0 + 60_000);
    let honest = holds.admit(
        &frame(0, 21, 10),
        a_minute_on,
        &mut Keys::over(link(0)),
        prepare(21),
    );
    assert_eq!(honest, Ok(0));
}
