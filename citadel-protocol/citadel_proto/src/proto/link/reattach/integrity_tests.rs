//! Each count a reattach carries is sealed: the client's in its proof, the server's in its answer
//! (`REATTACH_INTEGRITY_SINCE`). The older form is kept byte for byte for an older end, and a
//! client of a sealing server takes no other.

use super::answer::{answer, authenticated};
use super::frame::{decode_answer, encode_answer};
use super::proof::transcript;
use super::tests::{binding, session_keys, CID};
use super::*;
use crate::constants::REATTACH_INTEGRITY_SINCE;
use crate::proto::session_resume::ResumeToken;
use citadel_crypt::ratchets::stacked::StackedRatchet;
use citadel_user::serialization::SyncIO;
use embedded_semver::prelude::*;

/// `binding` with one count moved, each way a party in the path could move it.
fn altered(binding: ReattachBinding) -> [ReattachBinding; 4] {
    [
        ReattachBinding {
            received: binding.received + 3,
            ..binding
        },
        ReattachBinding {
            resend_floor: binding.resend_floor - 1,
            ..binding
        },
        ReattachBinding {
            sent: binding.sent + 1,
            ..binding
        },
        ReattachBinding {
            rekey_abandoned: !binding.rekey_abandoned,
            ..binding
        },
    ]
}

fn version(v: (u8, u8, u8)) -> Option<u32> {
    Some(
        Semver::new(v.0 as usize, v.1 as usize, v.2 as usize)
            .to_u32()
            .unwrap(),
    )
}

#[test]
fn every_count_a_reattach_carries_is_bound_in_its_proof() {
    let (token, (client, server)) = (ResumeToken::generate(), session_keys());
    let proof = seal_proof(&client, Integrity::Whole, &binding(1), &token).unwrap();
    assert!(proof_opens(
        &server,
        Integrity::Whole,
        &binding(1),
        &token,
        &proof
    ));
    for moved in altered(binding(1)) {
        assert!(
            !proof_opens(&server, Integrity::Whole, &moved, &token, &proof),
            "a moved count opened: {moved:?}"
        );
    }
}

/// Control, and the record of F1: the older form binds no count, so each moved one still opens.
/// It is kept only for an end before `REATTACH_INTEGRITY_SINCE`.
#[test]
fn the_older_form_binds_no_count() {
    let (token, (client, server)) = (ResumeToken::generate(), session_keys());
    let unbound = Integrity::CountsUnbound;
    let proof = seal_proof(&client, unbound, &binding(1), &token).unwrap();
    for moved in altered(binding(1)) {
        assert!(proof_opens(&server, unbound, &moved, &token, &proof));
    }
}

/// An older end reads and writes exactly what 0.12.14 sealed, so it still heals.
#[test]
fn the_older_form_is_what_an_older_end_seals() {
    let token = ResumeToken::generate();
    let b = binding(9);
    let mut v2 = b"citadel/link/reattach/2".to_vec();
    v2.extend_from_slice(&CID.to_be_bytes());
    v2.extend_from_slice(&9u64.to_be_bytes());
    v2.extend_from_slice(&token.to_bytes());
    v2.extend_from_slice(&5u32.to_be_bytes());
    assert_eq!(transcript(Integrity::CountsUnbound, &b, &token, 5), v2);
}

/// Neither form opens as the other: a proof cannot be passed off under the weaker one.
#[test]
fn a_proof_opens_only_in_the_form_it_was_sealed_in() {
    let (token, (client, server)) = (ResumeToken::generate(), session_keys());
    for (sealed, read) in [
        (Integrity::Whole, Integrity::CountsUnbound),
        (Integrity::CountsUnbound, Integrity::Whole),
    ] {
        let proof = seal_proof(&client, sealed, &binding(1), &token).unwrap();
        assert!(!proof_opens(&server, read, &binding(1), &token, &proof));
    }
}

#[test]
fn the_form_follows_the_version_the_other_end_signed_in_with() {
    let (major, minor, patch) = REATTACH_INTEGRITY_SINCE;
    assert_eq!(
        Integrity::with_peer(version((major, minor, patch - 1))),
        Integrity::CountsUnbound
    );
    assert_eq!(
        Integrity::with_peer(version(REATTACH_INTEGRITY_SINCE)),
        Integrity::Whole
    );
    assert_eq!(Integrity::with_peer(None), Integrity::CountsUnbound);
}

fn reattached() -> Reattached {
    Reattached {
        latest_version: 0,
        received: 21,
    }
}

/// The server seals under its end of the ratchet; the client opens under its own.
fn sealed(server: &StackedRatchet, b: &ReattachBinding) -> SealedReattached {
    match answer(server, Integrity::Whole, b, reattached()).unwrap() {
        ReattachAnswer::Sealed(sealed) => sealed,
        other => panic!("a client at the seal's version got {other:?}"),
    }
}

#[test]
fn a_sealed_answer_opens_only_for_its_own_reattach_and_count() {
    let (client, server) = session_keys();
    let (_, other) = session_keys();
    let s = sealed(&server, &binding(1));
    assert!(answer_opens(&client, &binding(1), &s.reattached, &s.seal));
    let moved = Reattached {
        received: 24,
        ..s.reattached
    };
    assert!(
        !answer_opens(&client, &binding(1), &moved, &s.seal),
        "count"
    );
    let newer = Reattached {
        latest_version: 1,
        ..s.reattached
    };
    assert!(
        !answer_opens(&client, &binding(1), &newer, &s.seal),
        "version"
    );
    assert!(
        !answer_opens(&client, &binding(2), &s.reattached, &s.seal),
        "attempt"
    );
    for moved in altered(binding(1)) {
        assert!(
            !answer_opens(&client, &moved, &s.reattached, &s.seal),
            "{moved:?}"
        );
    }
    let foreign = sealed(&other, &binding(1));
    assert!(
        !answer_opens(&client, &binding(1), &foreign.reattached, &foreign.seal),
        "keys"
    );
}

#[test]
fn a_client_takes_a_success_only_in_the_form_its_server_sends() {
    let (client, server) = session_keys();
    let b = binding(1);
    let whole = Integrity::Whole;
    let good = sealed(&server, &b);
    assert_eq!(
        authenticated(ReattachAnswer::Sealed(good.clone()), &client, whole, &b).unwrap(),
        Ok(reattached())
    );
    let mut rewritten = good.clone();
    rewritten.reattached.received += 3;
    assert!(authenticated(ReattachAnswer::Sealed(rewritten), &client, whole, &b).is_err());
    // Stripped of its seal by a party in the path: a downgrade, refused.
    let stripped = ReattachAnswer::Reattached(reattached());
    assert!(authenticated(stripped.clone(), &client, whole, &b).is_err());
    // An older server's success is taken as it always was, and only from an older server.
    let unbound = Integrity::CountsUnbound;
    assert_eq!(
        authenticated(stripped, &client, unbound, &b).unwrap(),
        Ok(reattached())
    );
    assert!(authenticated(ReattachAnswer::Sealed(good), &client, unbound, &b).is_err());
    let refused = ReattachAnswer::Refused(ReattachRefused {
        reason: ReattachRefusal::NotHeld,
    });
    assert_eq!(
        authenticated(refused, &client, whole, &b).unwrap(),
        Err(ReattachRefusal::NotHeld)
    );
}

#[test]
fn an_older_client_is_answered_in_the_form_it_reads() {
    let (_, server) = session_keys();
    let older = answer(&server, Integrity::CountsUnbound, &binding(1), reattached()).unwrap();
    assert_eq!(older, ReattachAnswer::Reattached(reattached()));
}

/// The sealed answer travels as a frame, and its count sits where the unsealed one's does
/// (after the variant and the version), so neither form moves an older reader's fields.
#[test]
fn a_sealed_answer_survives_its_frame_and_keeps_the_layout() {
    let (_, server) = session_keys();
    let sealed = ReattachAnswer::Sealed(sealed(&server, &binding(1)));
    assert_eq!(
        decode_answer(&encode_answer(&sealed).unwrap()).unwrap(),
        sealed
    );
    let unsealed = ReattachAnswer::Reattached(reattached())
        .serialize_to_vector()
        .unwrap();
    let both = sealed.serialize_to_vector().unwrap();
    assert_eq!(
        &unsealed[..4],
        &0u32.to_le_bytes(),
        "the older variant keeps index 0"
    );
    assert_eq!(
        &both[..4],
        &2u32.to_le_bytes(),
        "the sealed variant is appended"
    );
    assert_eq!(&unsealed[4..16], &both[4..16]);
}
