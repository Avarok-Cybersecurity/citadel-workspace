//! The proof and signature, with the real AEAD and FN-DSA-512 (TESTS.md A4, D2; T10).

use super::admission_fixture::{frame, DEVICE};
use super::chain::Challenge;
use super::transcript::*;
use super::wire::{LinkName, ResumeBinding, ResumeSigScheme};
use crate::proto::link::reattach::frame::MAX_FIRST_FRAME_LEN;
use crate::proto::link::reattach::tests::session_keys;
use crate::proto::session_resume::ResumeToken;
use citadel_crypt::ratchets::Ratchet;
use citadel_user::serialization::SyncIO;

const SERVER: ResponderId = ResponderId::new([0x5E; 32]);
const LINK: Challenge = Challenge([3; 32]);

fn binding(v: u32) -> ResumeBinding {
    ResumeBinding {
        ratchet_version: v,
        received: 40,
        sent: 12,
        ..frame(2, 7, v).binding
    }
}

/// One way each field a party in the path could rewrite, and the server that is not this one.
fn altered(b: ResumeBinding) -> Vec<ResumeBinding> {
    vec![
        ResumeBinding {
            link: LinkName::C2s {
                cid: 43,
                device: DEVICE,
            },
            ..b
        },
        ResumeBinding {
            link: LinkName::C2s {
                cid: 42,
                device: [9; 16],
            },
            ..b
        },
        ResumeBinding {
            epoch: b.epoch + 1,
            ..b
        },
        ResumeBinding {
            attempt: b.attempt + 1,
            ..b
        },
        ResumeBinding {
            mode: super::wire::ResumeMode::Redial,
            ..b
        },
        ResumeBinding {
            path_nonce: [0xAA; 32],
            ..b
        },
        ResumeBinding {
            transport_binding: Some([1; 32]),
            ..b
        },
        ResumeBinding {
            received: b.received + 3,
            ..b
        },
        ResumeBinding {
            resend_floor: b.resend_floor + 1,
            ..b
        },
        ResumeBinding {
            sent: b.sent + 1,
            ..b
        },
        ResumeBinding {
            rekey_abandoned: !b.rekey_abandoned,
            ..b
        },
        ResumeBinding {
            resend_from: b.resend_from + 1,
            ..b
        },
    ]
}

#[test]
fn a_tampered_count_in_a_resume_is_refused() {
    let ((client, server), token) = (session_keys(), ResumeToken::generate());
    let b = binding(client.version());
    let proof = seal_proof(&client, &SERVER, &b, &token, &LINK).unwrap();
    assert!(proof_opens(
        &server,
        &SERVER,
        &b,
        &token,
        Some(&LINK),
        &proof
    ));
    for moved in altered(b) {
        assert!(
            !proof_opens(&server, &SERVER, &moved, &token, Some(&LINK), &proof),
            "{moved:?}"
        );
    }
    let elsewhere = ResponderId::new([0x5F; 32]);
    assert!(
        !proof_opens(&server, &elsewhere, &b, &token, Some(&LINK), &proof),
        "another server"
    );
    let stranger = ResumeToken::generate();
    assert!(
        !proof_opens(&server, &SERVER, &b, &stranger, Some(&LINK), &proof),
        "another session"
    );
    let other_link = Challenge([4; 32]);
    assert!(
        !proof_opens(&server, &SERVER, &b, &token, Some(&other_link), &proof),
        "another link"
    );
    assert!(
        proof_opens(&server, &SERVER, &b, &token, None, &proof),
        "an old link: keys only"
    );
    let (_, foreign) = session_keys();
    assert!(
        !proof_opens(&foreign, &SERVER, &b, &token, None, &proof),
        "another session's keys"
    );
}

#[test]
fn a_proof_without_the_session_signing_key_is_refused() {
    let ((client, _), token) = (session_keys(), ResumeToken::generate());
    let scheme = ResumeSigScheme::FnDsa512Pornin03;
    let (registered, signing) = generate(scheme).unwrap();
    let (_, thief) = generate(scheme).unwrap();
    let b = binding(client.version());
    let proof = seal_proof(&client, &SERVER, &b, &token, &LINK).unwrap();
    let sig = sign(&signing, &b, &proof).unwrap();
    assert!(verifies(&registered, &b, &proof, &sig));
    let forged = sign(&thief, &b, &proof).unwrap();
    assert!(!verifies(&registered, &b, &proof, &forged), "another key");
    for moved in altered(b) {
        assert!(!verifies(&registered, &moved, &proof, &sig), "{moved:?}");
    }
    let mut other_proof = proof.clone();
    other_proof[0] ^= 1;
    assert!(
        !verifies(&registered, &b, &other_proof, &sig),
        "another proof"
    );
}

/// WIRE.md §3: a signed resume fits a path's first frame.
#[test]
fn a_signed_resume_fits_a_first_frame() {
    let ((client, _), token) = (session_keys(), ResumeToken::generate());
    let (_, signing) = generate(ResumeSigScheme::FnDsa512Pornin03).unwrap();
    let b = binding(client.version());
    let proof = seal_proof(&client, &SERVER, &b, &token, &LINK).unwrap();
    let sig = sign(&signing, &b, &proof).unwrap();
    assert_eq!(sig.len(), 666);
    let resume = super::wire::Resume {
        binding: b,
        proof,
        sig,
    };
    let len = resume.serialize_to_vector().unwrap().len();
    assert!(len < MAX_FIRST_FRAME_LEN, "{len} bytes");
}
