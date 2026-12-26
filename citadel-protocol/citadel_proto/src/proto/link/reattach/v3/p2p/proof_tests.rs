//! The proof and signature over a P2P chain, with the real P2P ratchet and FN-DSA-512 (P2P.md §8,
//! P1–P3). The transcript is the core's; what is P2P's is the link it names and whose
//! identity it is bound to.

use super::fixture::*;
use crate::proto::link::reattach::v3::chain::Challenge;
use crate::proto::link::reattach::v3::transcript::{proof_opens, verifies};
use crate::proto::link::reattach::v3::wire::{LinkName, Resume, ResumeBinding, Side};
use crate::proto::link::ResponderId;

fn opens(issuer: &Issuer, frame: &Resume, id: &ResponderId, link: &Challenge) -> bool {
    let b = &frame.binding;
    proof_opens(
        &issuer.ratchets.0,
        id,
        b,
        &token(),
        Some(link),
        &frame.proof,
    )
}

/// One way to rewrite each field of the link a P2P resume names.
fn renamed(b: ResumeBinding) -> Vec<ResumeBinding> {
    let LinkName::P2p {
        initiator,
        responder,
        connection,
        resumer,
    } = b.link
    else {
        unreachable!("a P2P binding")
    };
    let p2p = |initiator, responder, connection, resumer| ResumeBinding {
        link: LinkName::P2p {
            initiator,
            responder,
            connection,
            resumer,
        },
        ..b
    };
    vec![
        p2p(initiator, responder, connection + 1, resumer),
        p2p(responder, initiator, connection, resumer),
        p2p(initiator + 1, responder, connection, resumer),
        p2p(initiator, responder, connection, resumer.other()),
    ]
}

#[test]
fn each_ends_proof_opens_at_its_peer_under_the_real_p2p_ratchet() {
    for resumer in [Side::Initiator, Side::Responder] {
        let (issuer, me) = issued(link(1), resumer);
        let frame = me.resume(issuer.id, binding(link(1), resumer, 0, 1), &C0);
        assert!(opens(&issuer, &frame, &issuer.id, &C0), "{resumer:?}");
        assert!(verifies(&me.key, &frame.binding, &frame.proof, &frame.sig));
    }
}

#[test]
fn the_proof_and_signature_bind_every_field_of_the_link_named() {
    let (issuer, me) = issued(link(1), Side::Initiator);
    let frame = me.resume(issuer.id, binding(link(1), Side::Initiator, 0, 1), &C0);
    for rewritten in renamed(frame.binding) {
        let relayed = Resume {
            binding: rewritten,
            ..frame.clone()
        };
        assert!(
            !opens(&issuer, &relayed, &issuer.id, &C0),
            "opened over {rewritten:?}"
        );
        assert!(!verifies(&me.key, &rewritten, &frame.proof, &frame.sig));
    }
}

#[test]
fn a_proof_is_bound_to_its_issuers_identity_and_its_chain_link() {
    let (issuer, me) = issued(link(1), Side::Responder);
    let frame = me.resume(issuer.id, binding(link(1), Side::Responder, 0, 1), &C0);
    let other_identity = identity(Side::Responder);
    assert_ne!(other_identity, issuer.id);
    assert!(!opens(&issuer, &frame, &other_identity, &C0));
    assert!(!opens(&issuer, &frame, &issuer.id, &Challenge([1; 32])));
}

#[test]
fn a_responder_id_is_the_identity_keys_digest() {
    let key = [7u8; 1952];
    let id = ResponderId::of_identity_key(&key);
    assert_eq!(
        id.as_bytes(),
        &citadel_identity_digest::identity_digest(&key)
    );
    let mut other = key;
    other[1951] ^= 1;
    assert_ne!(id, ResponderId::of_identity_key(&other));
}
