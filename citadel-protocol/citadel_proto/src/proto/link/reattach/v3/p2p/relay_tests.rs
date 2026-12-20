//! A malicious relay against the issuer's real admission (P2P.md §4, §8 R1–R5, T1): the server
//! routes a P2P resume and can read its binding, but whatever it alters or replays is refused,
//! and nothing it does ends the link or raises a theft.

use super::fixture::*;
use crate::proto::link::reattach::v3::answer::confirm_digest;
use crate::proto::link::reattach::v3::wire::{LinkName, ResumeRefusal, Side};

fn hold(connection: u128, resumer: Side) -> LinkName {
    link(connection).chain(resumer)
}

#[test]
fn an_honest_relayed_resume_is_admitted_and_commits() {
    let (mut issuer, me) = issued(link(1), Side::Initiator);
    let frame = me.resume(issuer.id, binding(link(1), Side::Initiator, 0, 1), &C0);
    assert_eq!(issuer.admit(&frame), Ok(0));
    let confirm = confirm_digest(&[1; 32]);
    assert_eq!(
        issuer.holds.commit(&hold(1, Side::Initiator), 1, &confirm),
        Some(1)
    );
}

#[test]
fn a_relay_that_alters_a_count_is_refused() {
    let (mut issuer, me) = issued(link(1), Side::Initiator);
    let mut frame = me.resume(issuer.id, binding(link(1), Side::Initiator, 0, 1), &C0);
    frame.binding.received += 1;
    assert_eq!(issuer.admit(&frame), Err(ResumeRefusal::ProofInvalid));
    assert_eq!(issuer.holds.current(&hold(1, Side::Initiator)), Some(0));
}

#[test]
fn a_relay_that_alters_the_proof_or_the_signature_is_refused() {
    let (mut issuer, me) = issued(link(1), Side::Initiator);
    let honest = me.resume(issuer.id, binding(link(1), Side::Initiator, 0, 1), &C0);
    let mut proof = honest.clone();
    *proof.proof.last_mut().unwrap() ^= 1;
    let mut sig = honest.clone();
    sig.sig[10] ^= 1;
    for forged in [proof, sig] {
        assert_eq!(issuer.admit(&forged), Err(ResumeRefusal::ProofInvalid));
    }
    assert_eq!(
        issuer.admit(&honest),
        Ok(0),
        "forgeries cost the resumer nothing"
    );
}

/// The relay replays a resume onto another connection of the same pair: as sent, that link holds
/// no chain for it; rewritten to name that link, it does not open under that link's keys.
#[test]
fn a_relay_cannot_replay_a_resume_onto_another_link() {
    let (issuer_one, me) = issued(link(1), Side::Initiator);
    let (mut issuer_two, _) = issued(link(2), Side::Initiator);
    let frame = me.resume(issuer_one.id, binding(link(1), Side::Initiator, 0, 1), &C0);
    assert_eq!(issuer_two.admit(&frame), Err(ResumeRefusal::NotHeld));
    let mut renamed = frame;
    renamed.binding.link = hold(2, Side::Initiator);
    assert_eq!(issuer_two.admit(&renamed), Err(ResumeRefusal::ProofInvalid));
    assert_eq!(issuer_two.holds.current(&hold(2, Side::Initiator)), Some(0));
}

/// The relay reflects a resume back to its own sender, which issued the other chain of the same
/// link under the same exchange: not held as sent, and renamed as the other direction's it is
/// refused, though the sender's own ratchet is the one it was sealed under.
#[test]
fn a_relay_cannot_turn_a_resume_around() {
    let ends = Ends::of(link(1));
    let (_, me) = issued_on(&ends, link(1), Side::Initiator);
    let (mut sender, _) = issued_on(&ends, link(1), Side::Responder);
    let frame = me.resume(
        identity(Side::Responder),
        binding(link(1), Side::Initiator, 0, 1),
        &C0,
    );
    assert_eq!(sender.admit(&frame), Err(ResumeRefusal::NotHeld));
    let mut renamed = frame;
    renamed.binding.link = hold(1, Side::Responder);
    assert_eq!(sender.admit(&renamed), Err(ResumeRefusal::ProofInvalid));
    assert_eq!(sender.holds.current(&hold(1, Side::Responder)), Some(0));
}

#[test]
fn a_relay_replaying_a_committed_resume_raises_no_theft() {
    let (mut issuer, me) = issued(link(1), Side::Initiator);
    let frame = me.resume(issuer.id, binding(link(1), Side::Initiator, 0, 1), &C0);
    assert_eq!(issuer.admit(&frame), Ok(0));
    let confirm = confirm_digest(&[1; 32]);
    assert_eq!(
        issuer.holds.commit(&hold(1, Side::Initiator), 1, &confirm),
        Some(1)
    );
    assert_eq!(issuer.admit(&frame), Err(ResumeRefusal::StaleAttempt));
    assert_eq!(issuer.holds.current(&hold(1, Side::Initiator)), Some(1));
}

/// A tentative path the relay opened with a replay never commits: it lacks the confirm nonce,
/// which went out sealed on that path.
#[test]
fn a_replayed_resume_on_a_path_of_the_relays_own_never_commits() {
    let (mut issuer, me) = issued(link(1), Side::Initiator);
    let frame = me.resume(issuer.id, binding(link(1), Side::Initiator, 0, 1), &C0);
    assert_eq!(issuer.admit(&frame), Ok(0));
    let guessed = confirm_digest(&[0; 32]);
    assert_eq!(
        issuer.holds.commit(&hold(1, Side::Initiator), 1, &guessed),
        None
    );
    assert_eq!(issuer.holds.current(&hold(1, Side::Initiator)), Some(0));
}

/// A second holder of the resumer's ratchet and key makes a new valid proof over the consumed
/// link: the issuer ends its hold of that chain (P2P.md §7).
#[test]
fn a_clones_new_proof_over_a_consumed_link_is_theft() {
    let (mut issuer, me) = issued(link(1), Side::Initiator);
    let frame = me.resume(issuer.id, binding(link(1), Side::Initiator, 0, 1), &C0);
    assert_eq!(issuer.admit(&frame), Ok(0));
    let confirm = confirm_digest(&[1; 32]);
    assert_eq!(
        issuer.holds.commit(&hold(1, Side::Initiator), 1, &confirm),
        Some(1)
    );
    let clone = me.resume(issuer.id, binding(link(1), Side::Initiator, 0, 2), &C0);
    assert_eq!(issuer.admit(&clone), Err(ResumeRefusal::TheftSuspected));
    assert_eq!(issuer.holds.current(&hold(1, Side::Initiator)), None);
}
