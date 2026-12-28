//! What is handed over adds to what is held, and nothing goes but with its account.

use super::*;

fn key(byte: u8, root_held: bool) -> FileKey {
    FileKey {
        key: [byte; 32],
        root_held,
    }
}

fn keys(cid: u64, held: &[(u8, bool)]) -> FileKeys {
    let mut keys = FileKeys::default();
    let held: Vec<FileKey> = held.iter().map(|(byte, root)| key(*byte, *root)).collect();
    keys.add(cid, &held);
    keys
}

fn list(keys: &FileKeys, cid: u64) -> Vec<(u8, bool)> {
    keys.of(cid)
        .iter()
        .map(|key| (key.key[0], key.root_held))
        .collect()
}

#[test]
fn several_keys_of_several_accounts_read_back() {
    let mut held = keys(7, &[(1, true), (2, false)]);
    held.add(9, &[key(3, true)]);
    assert_eq!(FileKeys::decode(&held.encode().unwrap()).unwrap(), held);
}

#[test]
fn another_form_is_refused() {
    let mut later = keys(7, &[(1, true)]).encode().unwrap().to_vec();
    later[0] = 2;
    assert!(FileKeys::decode(&later).is_err());
    assert!(FileKeys::decode(&[]).is_err());
    assert!(FileKeys::decode(&[1, 9, 9]).is_err());
}

#[test]
fn following_the_writer_takes_its_order_and_keeps_what_it_did_not_name() {
    let mut held = keys(7, &[(1, true), (2, true)]);
    held.follow(&keys(7, &[(3, true), (2, true)]));
    assert_eq!(list(&held, 7), [(3, true), (2, true), (1, false)]);
}

#[test]
fn adding_never_moves_or_replaces_a_key_already_held() {
    let mut held = keys(7, &[(1, true)]);
    held.add(7, &[key(2, false), key(1, false)]);
    assert_eq!(list(&held, 7), [(1, true), (2, false)]);
}

#[test]
fn only_the_removed_accounts_keys_go() {
    let mut held = keys(7, &[(1, true)]);
    held.add(9, &[key(3, true)]);
    held.forget(7);
    assert!(held.of(7).is_empty());
    assert_eq!(list(&held, 9), [(3, true)]);
}

#[test]
fn a_debug_string_holds_no_key() {
    assert!(!format!("{:?}", keys(7, &[(171, true)])).contains("171"));
}
