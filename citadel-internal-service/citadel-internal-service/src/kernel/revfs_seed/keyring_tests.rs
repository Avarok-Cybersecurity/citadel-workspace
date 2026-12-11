//! The keyring's format and union: a vault from before keyrings reads as a ring of one, adopting
//! keeps this agent's current key, and nothing is added twice.

use super::*;

fn key(byte: u8) -> VaultKey {
    Zeroizing::new([byte; VAULT_KEY_LEN])
}

fn ring(bytes: &[u8]) -> Vec<u8> {
    VaultKeys::decode(bytes).unwrap().encode().to_vec()
}

#[test]
fn a_vault_from_before_keyrings_is_a_ring_of_one() {
    let old = [7u8; VAULT_KEY_LEN];
    let read = VaultKeys::decode(&old).unwrap();
    assert_eq!(*read.current, old);
    assert!(read.others.is_empty());
    assert_eq!(read.encode().as_slice(), &old);
}

#[test]
fn anything_but_whole_keys_is_refused() {
    assert!(VaultKeys::decode(&[]).is_err());
    assert!(VaultKeys::decode(&[1; 16]).is_err());
    assert!(VaultKeys::decode(&[1; 48]).is_err());
}

// Control: in `with`, take the incoming current key as this ring's → the first assertion fails.
#[test]
fn adopting_another_agents_keys_keeps_this_agents_current_key() {
    let mine = VaultKeys::of(key(1));
    let theirs = VaultKeys::of(key(2));
    let joined = mine.with(&theirs).expect("a key was added");
    assert_eq!(*joined.current, [1; VAULT_KEY_LEN]);
    assert_eq!(
        joined.all().cloned().collect::<Vec<_>>(),
        vec![[1; VAULT_KEY_LEN], [2; VAULT_KEY_LEN]]
    );
    assert_eq!(ring(&joined.encode()), joined.encode().to_vec());
}

#[test]
fn a_ring_that_already_holds_every_incoming_key_is_unchanged() {
    let mine = VaultKeys::of(key(1)).with(&VaultKeys::of(key(2))).unwrap();
    assert!(mine.with(&VaultKeys::of(key(1))).is_none());
    assert!(mine.with(&VaultKeys::of(key(2))).is_none());
    let both_ways = VaultKeys::of(key(2)).with(&VaultKeys::of(key(1))).unwrap();
    assert!(
        mine.with(&both_ways).is_none(),
        "the same keys in another order add nothing"
    );
}

#[test]
fn a_duplicate_in_a_stored_ring_is_read_once() {
    let stored = [[3u8; VAULT_KEY_LEN], [4; VAULT_KEY_LEN], [3; VAULT_KEY_LEN]].concat();
    assert_eq!(VaultKeys::decode(&stored).unwrap().all().count(), 2);
}
