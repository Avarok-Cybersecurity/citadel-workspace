//! A resume that was answered and never confirmed: its client may hold the link the answer gave
//! it, which a rekey may have given an index-twin. Both are admissible, each only by its own
//! proof, and nothing else is.

use super::admission::ResumeHolds;
use super::admission_fixture::*;
use super::chain::Challenge;
use super::wire::*;
use crate::proto::link::Millis;
use crate::proto::session_resume::ResumeToken;
use std::time::Duration;

/// The link a rekey moved the chain to, beside the answered attempt's `link(1)`.
const TWIN: Challenge = Challenge([0xAA; 32]);
const GRACE: Duration = Duration::from_secs(300);

/// Attempt 1 over link 0 was answered with `link(1)`, and never confirmed.
fn unconfirmed() -> (ResumeHolds, ResumeToken) {
    let (mut holds, token) = held(RATE);
    let answered = admit(&mut holds, &frame(0, 1, 10), &mut Keys::over(link(0)));
    assert_eq!(answered, Ok(0));
    holds.abandon(&KEY, 1);
    (holds, token)
}

/// [`unconfirmed`], with a rekey's link at the same index as the answered one.
fn unconfirmed_beside_a_rekey(rekey_first: bool) -> (ResumeHolds, ResumeToken) {
    let rekeyed = |holds: &mut ResumeHolds, token| {
        assert_eq!(holds.rotate(&KEY, token, (11, T0), |_, _| TWIN), Some(1));
    };
    if !rekey_first {
        let (mut holds, token) = unconfirmed();
        rekeyed(&mut holds, &token);
        return (holds, token);
    }
    let (mut holds, token) = held(RATE);
    rekeyed(&mut holds, &token);
    let mut keys = Keys {
        latest: 11,
        ..Keys::over(link(0))
    };
    assert_eq!(admit(&mut holds, &frame(0, 1, 10), &mut keys), Ok(0));
    holds.abandon(&KEY, 1);
    (holds, token)
}

#[test]
fn the_link_its_answer_gave_is_admitted_and_consumes_the_one_before() {
    let (mut holds, _) = unconfirmed();
    let next = frame(1, 2, 10);
    assert_eq!(admit(&mut holds, &next, &mut Keys::over(link(1))), Ok(1));
    assert_eq!(holds.current(&KEY), Some(1));
    assert_eq!(holds.commit(&KEY, 2, &[2; 32]), Some(2));
    let replay = admit(&mut holds, &next, &mut Keys::over(link(1)));
    assert_eq!(replay, Err(ResumeRefusal::StaleAttempt));
    let over_0 = admit(&mut holds, &frame(0, 3, 10), &mut Keys::over(link(0)));
    assert_eq!(over_0, Err(ResumeRefusal::TheftSuspected));
}

/// The client is a version behind the server, whose rekey it has yet to read.
#[test]
fn beside_a_rekeys_link_each_is_admitted_by_its_own_proof() {
    for rekey_first in [false, true] {
        for (c, v) in [(link(1), 10), (TWIN, 11)] {
            let (mut holds, _) = unconfirmed_beside_a_rekey(rekey_first);
            let mut keys = Keys {
                latest: 11,
                ..Keys::over(c)
            };
            let admitted = admit(&mut holds, &frame(1, 2, v), &mut keys);
            assert_eq!(admitted, Ok(1), "rekey first: {rekey_first}, {v}");
            assert_eq!(holds.commit(&KEY, 2, &[2; 32]), Some(2));
        }
    }
}

#[test]
fn nothing_else_is_admitted() {
    for rekeyed in [false, true] {
        let given = |f: Resume, mut keys: Keys, now: Millis| {
            let (mut holds, _) = match rekeyed {
                true => unconfirmed_beside_a_rekey(false),
                false => unconfirmed(),
            };
            let got = holds.admit(&f, now, &mut keys, prepare(f.binding.attempt));
            let still = holds.current(&KEY);
            assert_eq!(still, Some(u64::from(rekeyed)), "a refusal moved the chain");
            assert_eq!(holds.commit(&KEY, 1, &[1; 32]), None, "a late confirmation");
            got.expect_err("admitted")
        };
        let unproven = match rekeyed {
            true => ResumeRefusal::ProofInvalid,
            false => ResumeRefusal::UnknownEpoch,
        };
        let unsigned = Keys {
            signed: false,
            ..Keys::over(link(1))
        };
        let late = T0.after(FREEZE + GRACE);
        assert_eq!(given(frame(1, 2, 11), Keys::junk(), T0), unproven);
        assert_eq!(given(frame(1, 2, 11), unsigned, T0), unproven);
        assert_eq!(given(frame(1, 2, 11), Keys::over(link(1)), late), unproven);
        assert_eq!(
            given(frame(2, 2, 11), Keys::over(link(2)), T0),
            ResumeRefusal::UnknownEpoch
        );
    }
}

/// A client that acknowledged the rekey's link holds that one: the answered one is forgotten.
#[test]
fn the_answered_link_goes_once_the_client_acknowledged_the_rekeys() {
    let (mut holds, token) = unconfirmed_beside_a_rekey(false);
    holds.acknowledged(&KEY, &token, 1, UNNAMED);
    let mut keys = Keys {
        latest: 11,
        ..Keys::over(link(1))
    };
    let refused = admit(&mut holds, &frame(1, 2, 11), &mut keys);
    assert_eq!(refused, Err(ResumeRefusal::ProofInvalid));
}

/// The server was a version ahead of its client when it answered. The client's next resume, made
/// before the rekey reached it, is still sealed under the version it had. Control: date the link
/// by the server's latest alone: OutsideWindow.
#[test]
fn a_link_is_open_from_the_version_its_client_proved() {
    let (mut holds, _) = held(RATE);
    let ahead = |c| Keys {
        latest: 11,
        ..Keys::over(c)
    };
    let answered = |_: &Challenge, n| {
        prepare(1)(&link(0), n).map(|pending| super::admission::Pending {
            latest: 11,
            ..pending
        })
    };
    let first = holds.admit(&frame(0, 1, 10), T0, &mut ahead(link(0)), answered);
    assert_eq!(first, Ok(0));
    assert_eq!(holds.commit(&KEY, 1, &[1; 32]), Some(1));
    let older = admit(&mut holds, &frame(1, 2, 9), &mut ahead(link(1)));
    assert_eq!(older, Err(ResumeRefusal::OutsideWindow));
    let next = admit(&mut holds, &frame(1, 3, 10), &mut ahead(link(1)));
    assert_eq!(next, Ok(1));
}
