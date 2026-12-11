//! The identity's lifecycle against an in-memory store: created unlocked, locked, refused on a
//! wrong password, opened on the right one, exported, and recreated from its phrase elsewhere.
//!
//! Control: turn a failed unseal in `open` into an all-zero seed (any password opens) →
//! `a_wrong_password_never_opens_the_seed` goes red. Control: drop the check-byte comparison in
//! `phrase_decode` → `a_phrase_with_a_wrong_check_or_an_unknown_word_is_refused` goes red.

use super::*;
use crate::kernel::identity::test_ports::host;
use citadel_identity::{PhraseError, PHRASE_WORDS};
use citadel_internal_service_types::{IdentityOutcome, IdentityRefusal, IdentityState};

fn secret(text: &str) -> Zeroizing<Vec<u8>> {
    Zeroizing::new(text.as_bytes().to_vec())
}

#[tokio::test]
async fn an_identity_is_created_unlocked_and_a_second_is_refused() {
    let host = host();
    assert_eq!(
        host.status().await.unwrap(),
        IdentityOutcome::Status {
            state: IdentityState::None
        }
    );
    let IdentityOutcome::Created { id_fp, .. } = host.create(secret("unlock me")).await.unwrap()
    else {
        panic!("not created")
    };
    assert_eq!(
        host.status().await.unwrap(),
        IdentityOutcome::Status {
            state: IdentityState::Unlocked {
                id_fp: id_fp.clone()
            }
        }
    );
    let again = host.create(secret("unlock me")).await.unwrap_err();
    assert_eq!(again.0, IdentityRefusal::AlreadyExists);
    host.unlocked.lock();
    assert_eq!(
        host.status().await.unwrap(),
        IdentityOutcome::Status {
            state: IdentityState::Locked { id_fp }
        }
    );
}

#[tokio::test]
async fn a_wrong_password_never_opens_the_seed() {
    let host = host();
    host.create(secret("unlock me")).await.unwrap();
    host.unlocked.lock();
    let refused = host.unlock(secret("not it")).await.unwrap_err();
    assert_eq!(refused.0, IdentityRefusal::WrongPassword);
    assert!(host.unlocked.current().is_none());
    assert_eq!(
        host.export(secret("not it")).await.unwrap_err().0,
        IdentityRefusal::WrongPassword
    );
    host.unlock(secret("unlock me")).await.unwrap();
    assert!(host.unlocked.current().is_some());
}

#[tokio::test]
async fn the_phrase_recreates_the_same_identity_on_another_agent() {
    let first = host();
    let IdentityOutcome::Created { id_fp, pk } = first.create(secret("one")).await.unwrap() else {
        panic!("not created")
    };
    let IdentityOutcome::Exported { phrase } = first.export(secret("one")).await.unwrap() else {
        panic!("not exported")
    };
    assert_eq!(phrase.len(), 24);
    let second = host();
    let imported = second
        .import(secret(&phrase.join(" ")), secret("two"))
        .await
        .unwrap();
    assert_eq!(imported, IdentityOutcome::Imported { pk, id_fp });
}

const FIXED_SEED: [u8; SEED_LEN] = [7; SEED_LEN];

/// Every word is on the list and the check is wrong by construction, not by chance: the first 23
/// words of one seed's phrase and the last word of a seed differing only in its first byte. The
/// last word is the seed's final 3 bits (shared) then the check byte, so a different last word
/// can only carry a different check byte. (Swapping two words of a random phrase, as this test
/// once did, keeps the check one time in 256.)
fn a_phrase_with_a_wrong_check() -> Vec<&'static str> {
    let mut other = FIXED_SEED;
    other[0] ^= 1;
    let mut words = phrase_encode(&FIXED_SEED).to_vec();
    let last = phrase_encode(&other)[PHRASE_WORDS - 1];
    assert_ne!(
        words[PHRASE_WORDS - 1],
        last,
        "the two seeds' checks must differ"
    );
    words[PHRASE_WORDS - 1] = last;
    words
}

#[tokio::test]
async fn a_phrase_with_a_wrong_check_or_an_unknown_word_is_refused() {
    let host = host();
    let refused = host
        .import(
            secret(&a_phrase_with_a_wrong_check().join(" ")),
            secret("x"),
        )
        .await
        .unwrap_err();
    assert_eq!(
        refused,
        (
            IdentityRefusal::BadPhrase,
            PhraseError::Checksum.to_string()
        )
    );
    let mut unknown = phrase_encode(&FIXED_SEED).to_vec();
    unknown[5] = "citadel";
    let refused = host
        .import(secret(&unknown.join(" ")), secret("x"))
        .await
        .unwrap_err();
    assert_eq!(
        refused,
        (
            IdentityRefusal::BadPhrase,
            PhraseError::UnknownWord(5).to_string()
        )
    );
    assert_eq!(
        host.status().await.unwrap(),
        IdentityOutcome::Status {
            state: IdentityState::None
        }
    );
}
