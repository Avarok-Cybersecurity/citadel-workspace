//! The mailbox key book: made once per account, saved before it is used, kept across a restart,
//! and nothing that does not check is ever held.

use super::*;
use crate::kernel::p2p_kex::{FsPeerKeyStore, MemoryPeerKeyStore};
use async_trait::async_trait;

fn randomness(seed: u8) -> impl FnOnce() -> Result<Zeroizing<[u8; KEYGEN_RANDOM_LEN]>, String> {
    move || Ok(Zeroizing::new([seed; KEYGEN_RANDOM_LEN]))
}

fn never() -> impl FnOnce() -> Result<Zeroizing<[u8; KEYGEN_RANDOM_LEN]>, String> {
    || panic!("an account that has a key is never given another")
}

#[tokio::test]
async fn an_account_gets_one_key_pair_and_keeps_it_across_a_restart() {
    let dir = std::env::temp_dir().join(format!("mailbox-keys-{}", uuid::Uuid::new_v4()));
    let store = || -> Arc<dyn PeerKeyStore> {
        Arc::new(FsPeerKeyStore::named(
            dir.clone(),
            "mailbox-keys.bin",
            "mailbox-keys.bin.tmp",
        ))
    };
    let keys = MailboxKeys::load(store()).await.unwrap();
    let alice = keys.public_key_or_create(7, randomness(1)).await.unwrap();
    let bob = keys.public_key_or_create(8, randomness(2)).await.unwrap();
    assert_ne!(alice, bob);
    assert_eq!(keys.public_key_or_create(7, never()).await.unwrap(), alice);

    let again = MailboxKeys::load(store()).await.unwrap();
    let kept = again.public_key_or_create(7, never()).await;
    let _ = std::fs::remove_dir_all(&dir);
    assert_eq!(kept.unwrap(), alice, "the restarted agent has the same key");
    assert_eq!(alice, keypair([1; KEYGEN_RANDOM_LEN]).0);
}

/// A store that refuses every save, as a full disk does.
struct Refusing;

#[async_trait]
impl PeerKeyStore for Refusing {
    async fn load(&self) -> Result<Option<Vec<u8>>, String> {
        Ok(None)
    }
    async fn save(&self, _book: Vec<u8>) -> Result<(), String> {
        Err("disk full".into())
    }
}

#[tokio::test]
async fn a_key_that_could_not_be_saved_is_never_handed_out() {
    let keys = MailboxKeys::load(Arc::new(Refusing)).await.unwrap();
    assert!(keys.public_key_or_create(7, randomness(1)).await.is_err());
    assert!(keys.record(7).await.is_none());
}

#[tokio::test]
async fn a_record_that_does_not_check_is_refused_and_a_damaged_book_does_not_load() {
    let keys = MailboxKeys::load(Arc::new(MemoryPeerKeyStore::default()))
        .await
        .unwrap();
    let _ = keys.public_key_or_create(7, randomness(1)).await.unwrap();
    let mut damaged = keys.record(7).await.unwrap();
    damaged[1 + 1152] ^= 1;
    assert!(keys.adopt(8, damaged.clone()).await.is_err());
    let mut other_version = keys.record(7).await.unwrap();
    other_version[0] = 2;
    assert!(keys.adopt(8, other_version).await.is_err());
    assert!(keys.record(8).await.is_none());

    let store = MemoryPeerKeyStore::default();
    let mut book = 7u64.to_be_bytes().to_vec();
    book.extend_from_slice(&damaged);
    store.save(book.clone()).await.unwrap();
    assert!(MailboxKeys::load(Arc::new(store)).await.is_err());
    let truncated = MemoryPeerKeyStore::default();
    truncated
        .save(book[..book.len() - 1].to_vec())
        .await
        .unwrap();
    assert!(MailboxKeys::load(Arc::new(truncated)).await.is_err());
}

#[tokio::test]
async fn a_removed_account_has_no_key() {
    let keys = MailboxKeys::load(Arc::new(MemoryPeerKeyStore::default()))
        .await
        .unwrap();
    let _ = keys.public_key_or_create(7, randomness(1)).await.unwrap();
    keys.remove(7).await.unwrap();
    assert!(keys.records().await.is_empty());
    assert!(keys.secret(7).await.is_none());
}
