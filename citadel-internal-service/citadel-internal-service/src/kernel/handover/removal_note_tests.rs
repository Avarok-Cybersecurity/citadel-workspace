use super::*;
use crate::kernel::account_proof;
use citadel_internal_service_types::AccountProofChallenge;
use citadel_sdk::prelude::{KexAuth, RevocationList};

const NOW: u64 = 1_800_000_000_000;

fn key(seed: u8) -> AccountSigningKey {
    AccountSigningKey::from_seed([seed; 32])
}

fn note() -> RemovalNote {
    deleted(&key(1), 7, NOW)
}

#[test]
fn it_holds_as_it_was_signed_and_with_no_field_changed() {
    assert!(holds(&note(), NOW));
    let changed: [fn(&mut RemovalNote); 5] = [
        |note| note.cid = 8,
        |note| note.made_at_ms += 1,
        |note| note.act = RemovalAct::Removed,
        |note| note.public_key = key(2).public_key(),
        |note| note.signature[0] ^= 1,
    ];
    for (at, change) in changed.into_iter().enumerate() {
        let mut one = note();
        change(&mut one);
        assert!(!holds(&one, NOW), "change {at}");
    }
}

/// It is signed as it should be, and says something else.
#[test]
fn only_a_deletion_holds() {
    let mut one = note();
    one.act = RemovalAct::Removed;
    one.signature = key(1).sign(&statement(one.act, one.cid, &one.public_key, NOW));
    assert!(!holds(&one, NOW));
}

#[test]
fn it_counts_for_ninety_days_and_not_from_a_time_ahead() {
    for (now, counts) in [
        (NOW + LASTS_MS, true),
        (NOW + LASTS_MS + 1, false),
        (NOW - AHEAD_MS, true),
        (NOW - AHEAD_MS - 1, false),
    ] {
        assert_eq!(holds(&note(), now), counts, "{now}");
    }
}

#[test]
fn what_the_key_signs_elsewhere_is_no_note() {
    let (key, cid) = (key(1), 7);
    let challenge = AccountProofChallenge {
        run: vec![3; 32],
        number: vec![4; 32],
        connection: uuid::Uuid::from_u128(5),
    };
    let body = statement(RemovalAct::Deleted, cid, &key.public_key(), NOW);
    let copy = account_proof::copy_signature(&key, &challenge, cid);
    let revoked = RevocationList::issue(&key, 1, Vec::new());
    let elsewhere = [
        copy,
        Some(KexAuth::sign_with(&key, None, &body).signature),
        revoked.ok().map(|one| one.signature),
    ];
    for (at, signature) in elsewhere.into_iter().enumerate() {
        let signature = signature.unwrap();
        assert!(
            !holds(
                &RemovalNote {
                    signature,
                    ..note()
                },
                NOW
            ),
            "{at}"
        );
    }
}
