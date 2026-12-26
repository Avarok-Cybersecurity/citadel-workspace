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

/// WIRE.md §3: a signed resume fits a path's first frame, naming as many as it may.
#[test]
fn a_signed_resume_fits_a_first_frame() {
    let ((client, _), token) = (session_keys(), ResumeToken::generate());
    let (_, signing) = generate(ResumeSigScheme::FnDsa512Pornin03).unwrap();
    let mut b = binding(client.version());
    for digest in 0..super::given_up::MAX_GIVEN_UP as u8 {
        b.given_up.push([digest; 32]);
    }
    let proof = seal_proof(&client, &SERVER, &b, &token, &LINK).unwrap();
    let sig = sign(&signing, &b, &proof).unwrap();
    assert_eq!(sig.len(), 666);
    let resume = super::wire::Resume {
        binding: b,
        proof,
        sig,
    };
    let len = super::frame::encode_resume(&resume).unwrap().len();
    assert!(len < MAX_FIRST_FRAME_LEN, "{len} bytes");
}

fn naming(mut b: ResumeBinding, seeds: &[u8]) -> ResumeBinding {
    seeds.iter().for_each(|seed| b.given_up.push([*seed; 32]));
    b
}

/// The resumes a frame names are under its proof and its signature: naming others, more, fewer
/// or none makes another resume.
#[test]
fn the_resumes_a_frame_names_are_under_its_proof_and_its_signature() {
    let ((client, server), token) = (session_keys(), ResumeToken::generate());
    let (registered, signing) = generate(ResumeSigScheme::FnDsa512Pornin03).unwrap();
    let b = naming(binding(client.version()), &[1, 2]);
    let proof = seal_proof(&client, &SERVER, &b, &token, &LINK).unwrap();
    let sig = sign(&signing, &b, &proof).unwrap();
    let opens = |b: &ResumeBinding| proof_opens(&server, &SERVER, b, &token, Some(&LINK), &proof);
    assert!(opens(&b) && verifies(&registered, &b, &proof, &sig));
    let plain = binding(client.version());
    for (moved, how) in [
        (plain, "none"),
        (naming(plain, &[1]), "one fewer"),
        (naming(plain, &[1, 2, 3]), "one more"),
        (naming(plain, &[2, 1]), "another order"),
        (naming(plain, &[1, 9]), "another frame"),
    ] {
        assert!(!opens(&moved), "the proof, naming {how}");
        assert!(!verifies(&registered, &moved, &proof, &sig), "{how}");
    }
}

/// A list's bytes put where a neighbour's bytes go make the same run of bytes after the binding.
/// The two are still different messages: each has a domain of its own.
#[test]
fn a_list_moved_into_the_proof_beside_it_does_not_verify() {
    let ((client, _), token) = (session_keys(), ResumeToken::generate());
    let (registered, signing) = generate(ResumeSigScheme::FnDsa512Pornin03).unwrap();
    let named = naming(binding(client.version()), &[1, 2]);
    let proof = seal_proof(&client, &SERVER, &named, &token, &LINK).unwrap();
    let sig = sign(&signing, &named, &proof).unwrap();
    let plain = binding(client.version());
    let mut list_then_proof = named.given_up.encoded();
    list_then_proof.extend_from_slice(&proof);
    assert!(!verifies(&registered, &plain, &list_then_proof, &sig));
    // And the other way: a resume that names nothing, read as one whose proof starts with a list.
    let sig = sign(&signing, &plain, &list_then_proof).unwrap();
    assert!(verifies(&registered, &plain, &list_then_proof, &sig));
    assert!(!verifies(&registered, &named, &proof, &sig));
}

/// A resume that names nothing has the transcripts every release makes, and one that names any
/// has its list last, under a domain of its own.
#[test]
fn a_proofs_digest_is_under_the_domain_of_what_it_names() {
    use sha3::{Digest, Sha3_256};
    let token = ResumeToken::generate();
    let digest = |domain: &[u8], b: &ResumeBinding| -> [u8; 32] {
        Sha3_256::new()
            .chain_update(domain)
            .chain_update(SERVER.as_bytes())
            .chain_update(b.serialize_to_vector().unwrap())
            .chain_update(token.to_bytes())
            .chain_update(LINK.answer())
            .chain_update(b.given_up.encoded())
            .finalize()
            .into()
    };
    let (plain, named) = (binding(3), naming(binding(3), &[1]));
    let of = |b: &ResumeBinding| proof_digest(&SERVER, b, &token, &LINK).unwrap();
    assert_eq!(of(&plain), digest(b"citadel/resume/v3", &plain));
    assert_eq!(of(&named), digest(b"citadel/resume-given-up/v3", &named));
}
