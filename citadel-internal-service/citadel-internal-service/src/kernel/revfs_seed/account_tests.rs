//! Each account's roots, sealed under the vault's keys: stored only from a phrase, opened under
//! any key the vault holds, and sealed again under its current one.

use super::*;
use parking_lot::Mutex;
use std::collections::HashMap;

#[derive(Default)]
pub(crate) struct Records(pub Mutex<HashMap<u64, Vec<u8>>>);

#[async_trait]
impl SeedRecords for Records {
    async fn load(&self, cid: u64) -> Result<Option<Vec<u8>>, String> {
        Ok(self.0.lock().get(&cid).cloned())
    }
    async fn store(&self, cid: u64, sealed: Vec<u8>) -> Result<(), String> {
        self.0.lock().insert(cid, sealed);
        Ok(())
    }
}

/// A vault holding only the key `byte`.
fn ring(byte: u8) -> VaultKeys {
    VaultKeys::of(zeroize::Zeroizing::new([byte; 32]))
}

/// This agent's vault: one key.
fn vault() -> VaultKeys {
    ring(4)
}
const PHRASE_SEED: [u8; 32] = [9; 32];

#[tokio::test]
async fn an_account_with_no_stored_root_has_no_key_and_none_is_drawn() {
    let records = Records::default();
    let refused = establish(&records, &vault(), 7, "example.com").await;
    assert_eq!(refused.unwrap_err(), NO_ROOT);
    assert!(records.0.lock().is_empty(), "a root was drawn");
}

#[tokio::test]
async fn the_key_is_the_phrase_seeds_and_it_is_stored_sealed() {
    let records = Records::default();
    adopt(&records, &vault(), 7, &PHRASE_SEED, Adopt::Replace)
        .await
        .unwrap();
    let key = establish(&records, &vault(), 7, "example.com")
        .await
        .unwrap();
    let expected = RevfsKey::derive(&PHRASE_SEED, "example.com", 7).unwrap();
    assert_eq!(key.id(), expected.id());
    let sealed = records.0.lock().get(&7).cloned().unwrap();
    assert!(!sealed.windows(32).any(|w| w == PHRASE_SEED));
}

#[tokio::test]
async fn a_held_account_keeps_its_root_and_a_recovered_one_takes_the_phrases() {
    let records = Records::default();
    adopt(&records, &vault(), 7, &PHRASE_SEED, Adopt::Replace)
        .await
        .unwrap();
    adopt(&records, &vault(), 7, &[1; 32], Adopt::IfAbsent)
        .await
        .unwrap();
    let roots = load(&records, &vault(), 7).await.unwrap().unwrap();
    assert_eq!(
        *roots.current, PHRASE_SEED,
        "a held account's root was replaced"
    );
    adopt(&records, &vault(), 8, &[1; 32], Adopt::IfAbsent)
        .await
        .unwrap();
    assert_eq!(
        *load(&records, &vault(), 8).await.unwrap().unwrap().current,
        [1; 32]
    );
    adopt(&records, &vault(), 7, &[1; 32], Adopt::Replace)
        .await
        .unwrap();
    assert_eq!(
        *load(&records, &vault(), 7).await.unwrap().unwrap().current,
        [1; 32]
    );
}

#[tokio::test]
async fn accounts_and_servers_get_unrelated_keys() {
    let records = Records::default();
    for cid in [7, 8] {
        adopt(&records, &vault(), cid, &PHRASE_SEED, Adopt::Replace)
            .await
            .unwrap();
    }
    let a = establish(&records, &vault(), 7, "example.com")
        .await
        .unwrap();
    let b = establish(&records, &vault(), 8, "example.com")
        .await
        .unwrap();
    let other_server = establish(&records, &vault(), 7, "example.org")
        .await
        .unwrap();
    assert_ne!(a.id(), b.id());
    assert_ne!(a.id(), other_server.id());
}

#[tokio::test]
async fn roots_under_another_vault_key_are_refused_not_replaced() {
    let records = Records::default();
    adopt(&records, &vault(), 7, &PHRASE_SEED, Adopt::Replace)
        .await
        .unwrap();
    let sealed = records.0.lock().get(&7).cloned();
    assert!(establish(&records, &ring(5), 7, "example.com")
        .await
        .is_err());
    assert!(adopt(&records, &ring(5), 7, &[1; 32], Adopt::IfAbsent)
        .await
        .is_err());
    assert_eq!(records.0.lock().get(&7).cloned(), sealed);
}

// Roots another agent sealed open here under the key adopted from it, and are sealed again under
// this agent's own, after which the adopted key is no longer needed.
// Controls: try only the current key in `open` → the first establish fails; make `reseal` save
// nothing (or under the key that opened the roots) → the last establish fails.
#[tokio::test]
async fn roots_under_an_adopted_key_open_and_are_sealed_again_under_the_current_one() {
    let records = Records::default();
    adopt(&records, &ring(5), 7, &PHRASE_SEED, Adopt::Replace)
        .await
        .unwrap();
    assert!(
        establish(&records, &vault(), 7, "example.com")
            .await
            .is_err(),
        "the other agent's key is not this vault's yet"
    );
    let adopted = vault().with(&ring(5)).unwrap();
    let expected = RevfsKey::derive(&PHRASE_SEED, "example.com", 7).unwrap();
    let key = establish(&records, &adopted, 7, "example.com")
        .await
        .unwrap();
    assert_eq!(key.id(), expected.id());

    assert!(reseal(&records, &adopted, 7).await.unwrap(), "sealed again");
    assert!(!reseal(&records, &adopted, 7).await.unwrap(), "once");
    let key = establish(&records, &vault(), 7, "example.com")
        .await
        .unwrap();
    assert_eq!(key.id(), expected.id());
}

#[tokio::test]
async fn an_account_with_no_roots_is_not_sealed_again() {
    assert!(!reseal(&Records::default(), &vault(), 7).await.unwrap());
}
