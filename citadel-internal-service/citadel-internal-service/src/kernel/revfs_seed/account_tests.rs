//! Each account's roots, sealed under the vault's keys: stored only from a phrase, opened under
//! any key the vault holds, and sealed again under its current one.

use super::*;
use async_trait::async_trait;
use parking_lot::Mutex;
use std::collections::HashMap;

#[derive(Default)]
pub(crate) struct Records(
    pub Mutex<HashMap<u64, Vec<u8>>>,
    pub Mutex<HashMap<u64, Vec<u8>>>,
    pub Mutex<HashMap<u64, Vec<u8>>>,
);

impl Records {
    fn of(&self, entry: Entry) -> &Mutex<HashMap<u64, Vec<u8>>> {
        match entry {
            Entry::Roots => &self.0,
            Entry::Every => &self.1,
            Entry::Shut => &self.2,
        }
    }
}

#[async_trait]
impl SeedRecords for Records {
    async fn load(&self, cid: u64, entry: Entry) -> Result<Option<Vec<u8>>, String> {
        Ok(self.of(entry).lock().get(&cid).cloned())
    }
    async fn store(&self, cid: u64, entry: Entry, sealed: Vec<u8>) -> Result<(), String> {
        self.of(entry).lock().insert(cid, sealed);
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

#[tokio::test]
async fn pairing_again_adds_to_the_roots_a_device_holds() {
    let records = Records::default();
    adopt(&records, &vault(), 7, &PHRASE_SEED, Adopt::Replace)
        .await
        .unwrap();
    put_first(&records, &vault(), 7, Roots::new(&[1; 32]))
        .await
        .unwrap();
    let roots = load(&records, &vault(), 7).await.unwrap().unwrap();
    assert_eq!(*roots.current, [1; 32]);
    assert!(roots.all().any(|root| **root == PHRASE_SEED));
}

/// What an agent up to 0.15.38 does to an account: it writes only the first entry.
async fn older_agent_leaves(records: &Records, roots: &Roots) {
    let sealed = sealed(roots, &vault(), 7).unwrap();
    records.store(7, Entry::Roots, sealed).await.unwrap();
}

#[tokio::test]
async fn roots_an_older_agent_drops_are_found_again() {
    let records = Records::default();
    let mut held = Roots::new(&[1; 32]);
    held.rotate(&[2; 32]);
    save(&records, &vault(), 7, &held).await.unwrap();

    older_agent_leaves(&records, &Roots::new(&[2; 32])).await;
    let roots = load(&records, &vault(), 7).await.unwrap().unwrap();
    assert_eq!(*roots.current, [2; 32]);
    assert_eq!(roots.all().count(), 2);

    older_agent_leaves(&records, &Roots::new(&[3; 32])).await;
    assert!(reseal(&records, &vault(), 7).await.unwrap());
    let roots = load(&records, &vault(), 7).await.unwrap().unwrap();
    assert_eq!(
        *roots.current, [3; 32],
        "the older agent's is the current one"
    );
    assert_eq!(roots.all().count(), 3);
}

#[tokio::test]
async fn an_account_from_an_older_agent_gets_its_second_entry_at_the_first_look() {
    let records = Records::default();
    older_agent_leaves(&records, &Roots::new(&[1; 32])).await;
    assert!(reseal(&records, &vault(), 7).await.unwrap());
    assert!(records.1.lock().contains_key(&7));
    assert!(!reseal(&records, &vault(), 7).await.unwrap(), "once");
}

#[tokio::test]
async fn roots_that_do_not_open_are_set_aside_and_found_when_their_key_comes_back() {
    let records = Records::default();
    save(&records, &ring(5), 7, &Roots::new(&[1; 32]))
        .await
        .unwrap();
    adopt(&records, &vault(), 7, &PHRASE_SEED, Adopt::Replace)
        .await
        .unwrap();
    let held = openable(&records, &vault(), 7).await.unwrap().unwrap();
    assert_eq!(held.all().count(), 1, "the typed phrase's");
    assert!(sealed_only_under(&records, &vault(), 7).await.is_ok());

    let back = vault().with(&ring(5)).unwrap();
    let held = openable(&records, &back, 7).await.unwrap().unwrap();
    assert_eq!(*held.current, PHRASE_SEED);
    assert!(held.all().any(|root| **root == [1; 32]));
}
