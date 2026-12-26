//! A lost confirmation (P2P.md §6, "Lost confirmation"). The resumer advances its chain when it
//! reads the answer, before its confirmation is written; a C2S drop can lose that confirmation, or
//! lose nothing but the news that it committed. Either way the issuer still admits the resumer's
//! next link, so neither split ends the link, and neither reads as theft. The interleavings are
//! forced by calling the production steps in that order, over real P2P ratchets and FN-DSA keys.

use super::end::LinkEnd;
use super::fixture::*;
use super::swap::{answer, confirmed, open_path, resumed, Answered};
use crate::proto::link::reattach::v3::wire::{Resume, ResumeRefusal};
use crate::proto::link::Millis;
use std::time::Duration;

const GRACE: Duration = Duration::from_secs(300);

fn answered(
    ends: &Ends,
    responder: &mut LinkEnd,
    frame: &Resume,
    now: Millis,
) -> Result<Answered, ResumeRefusal> {
    let n = frame.binding.attempt as u8;
    answer(
        responder,
        frame,
        None,
        now,
        &ends.responder,
        0,
        [n; 32],
        [!n; 32],
    )
}

/// The initiator resumes over link 0, reads the answer (and so advances to link 1), and its
/// confirmation is lost. `abandoned`: the responder's seal deadline passed before the next resume.
fn confirmation_lost(abandoned: bool) -> (Ends, LinkEnd, LinkEnd) {
    let (ends, mut initiator, mut responder) = paired();
    let frame = open_path(&mut initiator, &ends.initiator.0, None, path(1)).unwrap();
    let a = answered(&ends, &mut responder, &frame, T0).unwrap();
    let _lost = resumed(&mut initiator, &ends.initiator.0, &frame, &a.sealed).unwrap();
    if abandoned {
        responder.abandon(a.attempt);
    }
    assert_eq!(responder.issued_current(), Some(0));
    (ends, initiator, responder)
}

/// The resume after the lost confirmation, `after` past it, its own confirmation delivered.
fn resumes_again(
    (ends, initiator, responder): (&Ends, &mut LinkEnd, &mut LinkEnd),
    after: Duration,
) -> Result<(Resume, Option<u64>), ResumeRefusal> {
    let frame = open_path(initiator, &ends.initiator.0, None, path(2)).unwrap();
    assert_eq!(
        frame.binding.epoch, 1,
        "the initiator advanced on the answer"
    );
    let a = answered(ends, responder, &frame, T0.after(after))?;
    assert_eq!(
        responder.issued_current(),
        Some(1),
        "link 0 committed there"
    );
    let (confirm, _) = resumed(initiator, &ends.initiator.0, &frame, &a.sealed).unwrap();
    Ok((
        frame.clone(),
        confirmed(responder, &ends.responder.0, &confirm),
    ))
}

/// Control: build the issuer's end without `with_lookahead` (`LinkEnd::new`): UnknownEpoch.
#[test]
fn after_a_lost_confirmation_the_next_resume_lands() {
    for abandoned in [false, true] {
        let (ends, mut initiator, mut responder) = confirmation_lost(abandoned);
        let ends_of = (&ends, &mut initiator, &mut responder);
        let (_, committed) = resumes_again(ends_of, SEAL).expect("the next resume is admitted");
        assert_eq!(committed, Some(2), "abandoned: {abandoned}");
    }
}

/// The responder committed and only its news was lost: nothing special is needed, as the
/// initiator advanced on the answer. Control: drop `end.advance` from `swap::resumed`, the
/// approved-then-rejected "advance on the acknowledgement" (option C): TheftSuspected.
#[test]
fn a_lost_acknowledgement_is_not_theft() {
    let (ends, mut initiator, mut responder) = paired();
    let frame = open_path(&mut initiator, &ends.initiator.0, None, path(1)).unwrap();
    let a = answered(&ends, &mut responder, &frame, T0).unwrap();
    let (confirm, _) = resumed(&mut initiator, &ends.initiator.0, &frame, &a.sealed).unwrap();
    assert_eq!(
        confirmed(&mut responder, &ends.responder.0, &confirm),
        Some(1)
    );
    let next = open_path(&mut initiator, &ends.initiator.0, None, path(2)).unwrap();
    let admitted = answered(&ends, &mut responder, &next, T0.after(SEAL)).map(|_| ());
    assert!(admitted.is_ok(), "{admitted:?}");
}

/// Control: drop the expiry in `ResumeHolds::admit`: the proof is admitted.
#[test]
fn the_remembered_link_expires() {
    for abandoned in [false, true] {
        let (ends, mut initiator, mut responder) = confirmation_lost(abandoned);
        let ends_of = (&ends, &mut initiator, &mut responder);
        let late = resumes_again(ends_of, SEAL + GRACE).map(|_| ());
        assert_eq!(late, Err(ResumeRefusal::UnknownEpoch));
        assert_eq!(responder.issued_current(), Some(0));
    }
}

/// Once the proof over the remembered link committed, its replay is only stale, and a new valid
/// proof over link 0, consumed there, is refused as theft, as for any consumed link. Here that
/// proof is the initiator's own, made before and arriving late: the responder cannot tell. Controls: drop the
/// `committed` insert from `admit::install` (the replay reads as theft); skip the `install` of
/// the remembered attempt (the proof over link 0 reads as stale).
#[test]
fn the_committed_lookahead_is_consumed_like_any_link() {
    let (ends, mut initiator, mut responder) = paired();
    // First, as the end waits only for the answer to the resume it made last.
    let over_0 = open_path(&mut initiator, &ends.initiator.0, None, path(9)).unwrap();
    let first = open_path(&mut initiator, &ends.initiator.0, None, path(1)).unwrap();
    let a = answered(&ends, &mut responder, &first, T0).unwrap();
    let _lost = resumed(&mut initiator, &ends.initiator.0, &first, &a.sealed).unwrap();
    let ends_of = (&ends, &mut initiator, &mut responder);
    let (replayed, committed) = resumes_again(ends_of, SEAL).unwrap();
    assert_eq!(committed, Some(2));
    let replay = answered(&ends, &mut responder, &replayed, T0.after(SEAL)).map(|_| ());
    assert_eq!(replay, Err(ResumeRefusal::StaleAttempt));
    let theft = answered(&ends, &mut responder, &over_0, T0.after(SEAL)).map(|_| ());
    assert_eq!(theft, Err(ResumeRefusal::TheftSuspected));
}

/// Nothing else is widened: link 2 is still unknown, and a proof over the remembered link that
/// does not verify is refused as it was before (UnknownEpoch), with nothing committed.
#[test]
fn only_the_one_remembered_link_is_admitted_and_only_by_a_valid_proof() {
    let (ends, mut initiator, mut responder) = confirmation_lost(true);
    let frame = open_path(&mut initiator, &ends.initiator.0, None, path(2)).unwrap();
    let mut two_ahead = frame.clone();
    two_ahead.binding.epoch = 2;
    let mut forged = frame.clone();
    *forged.proof.last_mut().unwrap() ^= 1;
    for refused in [two_ahead, forged] {
        let got = answered(&ends, &mut responder, &refused, T0).map(|_| ());
        assert_eq!(got, Err(ResumeRefusal::UnknownEpoch));
        assert_eq!(responder.issued_current(), Some(0));
    }
    assert!(answered(&ends, &mut responder, &frame, T0).is_ok());
    assert_eq!(responder.issued_current(), Some(1));
}
