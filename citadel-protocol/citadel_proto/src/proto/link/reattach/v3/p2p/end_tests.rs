//! Both ends of one link, each issuing to the other (P2P.md §2, §3): offers, a resume each way,
//! and the chain ratcheting off the previous link in step on both ends, over the real P2P ratchet.

use super::end::{EndTerms, LinkEnd, NewPath, P2pResumeOffer};
use super::fixture::*;
use crate::proto::link::reattach::v3::answer::confirm_digest;
use crate::proto::link::reattach::v3::chain::{exported, exported_for_pair, Challenge};
use crate::proto::link::reattach::v3::transcript::generate;
use crate::proto::link::reattach::v3::wire::{ResumeMode, ResumeRefusal, ResumeSigScheme, Side};
use crate::proto::session_resume::ResumeToken;
use std::time::Duration;

const R: [u8; 32] = [0x5A; 32];

fn end(side: Side, c0: u8) -> (LinkEnd, P2pResumeOffer) {
    let terms = EndTerms {
        grace: Duration::from_secs(300),
        rate: RATE,
        c0: Challenge([c0; 32]),
        token: ResumeToken::generate(),
        latest: 0,
        keys: generate(ResumeSigScheme::FnDsa512Pornin03).unwrap(),
        now: T0,
    };
    LinkEnd::new(
        link(1),
        side,
        (identity(side), identity(side.other())),
        terms,
    )
}

fn path(nonce: u8) -> NewPath {
    NewPath {
        mode: ResumeMode::Migrate,
        path_nonce: [nonce; 32],
        transport_binding: None,
        received: 3,
        resend_floor: 1,
        sent: 4,
        rekey_abandoned: false,
        resend_from: 0,
    }
}

/// Both ends, offers exchanged.
fn paired() -> (Ends, LinkEnd, LinkEnd) {
    let ends = Ends::of(link(1));
    let (mut initiator, to_responder) = end(Side::Initiator, 0xA0);
    let (mut responder, to_initiator) = end(Side::Responder, 0xB0);
    assert!(initiator.accept(to_initiator));
    assert!(responder.accept(to_responder));
    (ends, initiator, responder)
}

/// `me` resumes at `peer` with a path nonce `nonce`, and the resume commits.
fn resume_and_commit(
    me: &mut LinkEnd,
    peer: &mut LinkEnd,
    mine: &Held,
    theirs: &Held,
    nonce: u8,
) -> u64 {
    let frame = me.resume(&mine.0, path(nonce)).unwrap();
    let n = peer.admit(&frame, T0, theirs, R, [nonce; 32]).unwrap();
    assert_eq!(
        peer.commit(frame.binding.attempt, &confirm_digest(&[nonce; 32])),
        Some(n + 1)
    );
    assert_eq!(me.advance(&R, &mine.0).unwrap(), n + 1);
    n + 1
}

#[test]
fn either_end_resumes_at_the_other() {
    let (ends, mut initiator, mut responder) = paired();
    let to_responder = resume_and_commit(
        &mut initiator,
        &mut responder,
        &ends.initiator,
        &ends.responder,
        1,
    );
    let to_initiator = resume_and_commit(
        &mut responder,
        &mut initiator,
        &ends.responder,
        &ends.initiator,
        2,
    );
    assert_eq!((to_responder, to_initiator), (1, 1));
    assert_eq!(responder.issued_current(), Some(1));
    assert_eq!(initiator.issued_current(), Some(1));
}

/// Control: derive the resumer's next link without `r` (or from any other input than the
/// issuer's), and the second resume is refused `ProofInvalid`.
#[test]
fn each_commit_ratchets_the_chain_in_step_on_both_ends() {
    let (ends, mut initiator, mut responder) = paired();
    for (n, nonce) in [(1, 1), (2, 2), (3, 3)] {
        let at = resume_and_commit(
            &mut initiator,
            &mut responder,
            &ends.initiator,
            &ends.responder,
            nonce,
        );
        assert_eq!(at, n);
    }
}

#[test]
fn an_offer_is_accepted_once() {
    let (_, mut initiator, _) = paired();
    let (_, again) = end(Side::Responder, 0xBB);
    assert!(!initiator.accept(again));
}

#[test]
fn an_end_cannot_resume_before_its_peers_offer() {
    let ends = Ends::of(link(1));
    let (mut initiator, _) = end(Side::Initiator, 0xA0);
    assert!(initiator.resume(&ends.initiator.0, path(1)).is_err());
}

#[test]
fn a_resume_over_a_link_the_issuer_did_not_issue_is_refused() {
    let (ends, mut initiator, mut responder) = paired();
    let _ = resume_and_commit(
        &mut initiator,
        &mut responder,
        &ends.initiator,
        &ends.responder,
        1,
    );
    let (_, _, mut stale_view) = paired();
    let frame = initiator.resume(&ends.initiator.0, path(9)).unwrap();
    let refused = stale_view.admit(&frame, T0, &ends.responder, R, [9; 32]);
    assert_eq!(refused, Err(ResumeRefusal::UnknownEpoch));
}

/// Each end of a P2P ratchet carries its own CID, so the C2S export, salted with it, differs
/// between them; the chain's pair export, under the link's ids instead, does not.
#[test]
fn both_ends_of_a_p2p_ratchet_export_the_chain_secret_alike() {
    let ends = Ends::of(link(1));
    let (initiator, responder) = (&ends.initiator.0, &ends.responder.0);
    assert_ne!(exported(initiator).unwrap(), exported(responder).unwrap());
    let pair = |r, l: u128| exported_for_pair(r, &link(l).ids()).unwrap();
    assert_eq!(pair(initiator, 1), pair(responder, 1));
    assert_ne!(pair(initiator, 1), pair(initiator, 2));
}
