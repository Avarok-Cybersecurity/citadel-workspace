//! Every route change of a P2P link is a resume (P2P.md §5, S1–S4): relayed to direct, direct to
//! relayed, QUIC to TCP, each the same three frames, over the real P2P ratchet, with real
//! FN-DSA-512 keys. A path spliced in between is refused, and an answer or confirmation from
//! anyone but the link's ends changes nothing.

use super::end::LinkEnd;
use super::fixture::*;
use super::swap::{answer, confirmed, open_path, resumed, Answered, PathCerts};
use crate::proto::link::reattach::v3::wire::{ResumeRefusal, Side};

const QUIC: PathCerts = PathCerts {
    resumer: [0x11; 32],
    issuer: [0x22; 32],
};
const TCP: PathCerts = PathCerts {
    resumer: [0x33; 32],
    issuer: [0x44; 32],
};

/// The initiator moves the link onto a path it sees as `mine`, the responder as `theirs`, and the
/// move commits; returns the index both ends are at.
fn swap(
    ends: &Ends,
    (me, peer): (&mut LinkEnd, &mut LinkEnd),
    (mine, theirs): (Option<PathCerts>, Option<PathCerts>),
    nonce: u8,
) -> Result<u64, ResumeRefusal> {
    let frame = open_path(me, &ends.initiator.0, mine, path(nonce)).unwrap();
    let Answered { attempt, sealed } = answer(
        peer,
        &frame,
        theirs,
        T0,
        &ends.responder,
        7,
        [nonce; 32],
        [nonce ^ 0xFF; 32],
    )?;
    assert_eq!(attempt, frame.binding.attempt);
    let (confirm, told) = resumed(me, &ends.initiator.0, &frame, &sealed).unwrap();
    assert_eq!(told.received, 7);
    Ok(confirmed(peer, &ends.responder.0, &confirm).expect("the move commits"))
}

#[test]
fn relayed_to_direct_then_direct_to_relayed_then_quic_to_tcp_each_commit() {
    let (ends, mut initiator, mut responder) = paired();
    let ends_of = (&mut initiator, &mut responder);
    assert_eq!(swap(&ends, ends_of, (Some(QUIC), Some(QUIC)), 1), Ok(1));
    let ends_of = (&mut initiator, &mut responder);
    assert_eq!(swap(&ends, ends_of, (None, None), 2), Ok(2));
    let ends_of = (&mut initiator, &mut responder);
    assert_eq!(swap(&ends, ends_of, (Some(TCP), Some(TCP)), 3), Ok(3));
    assert_eq!(responder.issued_current(), Some(3));
}

/// Something between the ends terminates the new path: each end sees a certificate the other did
/// not present. Its proof is refused before anything is consumed, and the honest path then moves.
#[test]
fn a_spliced_path_is_refused_and_the_honest_one_still_moves() {
    let (ends, mut initiator, mut responder) = paired();
    let spliced = PathCerts {
        issuer: [0xEE; 32],
        ..QUIC
    };
    let ends_of = (&mut initiator, &mut responder);
    let refused = swap(&ends, ends_of, (Some(spliced), Some(QUIC)), 1);
    assert_eq!(refused, Err(ResumeRefusal::ProofInvalid));
    let ends_of = (&mut initiator, &mut responder);
    let relayed_as_direct = swap(&ends, ends_of, (None, Some(QUIC)), 2);
    assert_eq!(relayed_as_direct, Err(ResumeRefusal::ProofInvalid));
    assert_eq!(responder.issued_current(), Some(0));
    let ends_of = (&mut initiator, &mut responder);
    assert_eq!(swap(&ends, ends_of, (Some(QUIC), Some(QUIC)), 3), Ok(1));
}

/// An answer the resumer cannot open (altered, or another attempt's) advances nothing, and a
/// confirmation that is not the resumer's commits nothing.
#[test]
fn a_forged_answer_or_confirmation_changes_nothing() {
    let (ends, mut initiator, mut responder) = paired();
    let frame = open_path(&mut initiator, &ends.initiator.0, Some(QUIC), path(1)).unwrap();
    let a = answer(
        &mut responder,
        &frame,
        Some(QUIC),
        T0,
        &ends.responder,
        0,
        [1; 32],
        [2; 32],
    )
    .unwrap();
    let mut altered = a.sealed.clone();
    *altered.last_mut().unwrap() ^= 1;
    assert!(resumed(&mut initiator, &ends.initiator.0, &frame, &altered).is_err());
    let forged = crate::proto::link::reattach::v3::answer::seal_confirm(
        &ends.initiator.0,
        a.attempt,
        &[0; 32],
    )
    .unwrap();
    assert_eq!(confirmed(&mut responder, &ends.responder.0, &forged), None);
    assert_eq!(responder.issued_current(), Some(0));
    let (confirm, _) = resumed(&mut initiator, &ends.initiator.0, &frame, &a.sealed).unwrap();
    assert_eq!(
        confirmed(&mut responder, &ends.responder.0, &confirm),
        Some(1)
    );
}

/// The responder moves the link too, by the chain the initiator issued it.
#[test]
fn either_end_moves_the_link() {
    let (ends, mut initiator, mut responder) = paired();
    let frame = open_path(&mut responder, &ends.responder.0, Some(QUIC), path(1)).unwrap();
    assert!(matches!(
        frame.binding.link,
        crate::proto::link::reattach::v3::wire::LinkName::P2p {
            resumer: Side::Responder,
            ..
        }
    ));
    let a = answer(
        &mut initiator,
        &frame,
        Some(QUIC),
        T0,
        &ends.initiator,
        0,
        [3; 32],
        [4; 32],
    )
    .unwrap();
    let (confirm, _) = resumed(&mut responder, &ends.responder.0, &frame, &a.sealed).unwrap();
    assert_eq!(
        confirmed(&mut initiator, &ends.initiator.0, &confirm),
        Some(1)
    );
}
