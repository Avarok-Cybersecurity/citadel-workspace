//! Letting go of the vault never takes the only way to an account's root.

use super::*;
use citadel_sdk::prelude::RevfsKey;
use zeroize::Zeroizing;

fn key(byte: u8, root_held: bool) -> FileKey {
    FileKey::of(
        &RevfsKey::from_stored(Zeroizing::new([byte; 32])),
        root_held,
    )
}

fn keys(bytes: &[u8]) -> Vec<FileKey> {
    bytes.iter().map(|byte| key(*byte, true)).collect()
}

fn copy(accounts: &[u64]) -> Copy {
    Copy {
        from_the_writer: true,
        complete: true,
        accounts: accounts.iter().copied().collect(),
    }
}

fn open(cid: u64, roots: &[u8], handed: &[u8]) -> HeldAccount {
    with(cid, HeldRoots::Open(keys(roots)), handed)
}

fn with(cid: u64, roots: HeldRoots, handed: &[u8]) -> HeldAccount {
    HeldAccount {
        cid,
        roots,
        handed: keys(handed),
    }
}

fn named(refused: Result<(), Stays>) -> Vec<u64> {
    match refused {
        Err(Stays::Accounts(accounts)) => accounts.into_iter().map(|(cid, _)| cid).collect(),
        other => panic!("no account is in the way: {other:?}"),
    }
}

// The rule does let go: without this, keeping everything would pass every test below.
#[test]
fn covered_accounts_let_the_vault_go() {
    let held = [
        open(1, &[1, 2], &[2, 1, 9]),
        open(2, &[3], &[3]),
        with(3, HeldRoots::NoneOpen, &[]),
    ];
    assert_eq!(may_drop(&copy(&[1, 2, 3]), &held), Ok(()));
}

#[test]
fn a_copy_that_is_not_the_installed_agents_keeps_the_vault() {
    let mut own = copy(&[1]);
    own.from_the_writer = false;
    let held = [open(1, &[1], &[1])];
    assert!(matches!(may_drop(&own, &held), Err(Stays::Copy(_))));
}

#[test]
fn a_copy_cut_short_keeps_the_vault() {
    let mut cut = copy(&[1]);
    cut.complete = false;
    let held = [open(1, &[1], &[1])];
    assert!(matches!(may_drop(&cut, &held), Err(Stays::Copy(_))));
}

#[test]
fn an_account_only_in_the_browser_keeps_the_vault() {
    let held = [open(1, &[1], &[1]), open(7, &[5], &[5])];
    assert_eq!(named(may_drop(&copy(&[1]), &held)), [7]);
}

// One of several accounts differs: the vault stays, and only that account is named.
#[test]
fn a_root_without_an_equal_key_keeps_the_vault() {
    for handed in [&[][..], &[9], &[1]] {
        let held = [open(1, &[1, 2], handed), open(2, &[3], &[3])];
        assert_eq!(named(may_drop(&copy(&[1, 2]), &held)), [1]);
    }
}

// The installed agent may have been handed the key itself, and not its root.
#[test]
fn an_equal_key_whose_root_is_not_there_keeps_the_vault() {
    let mut held = open(1, &[1], &[]);
    held.handed = vec![key(1, false)];
    assert_eq!(named(may_drop(&copy(&[1]), &[held])), [1]);
}

#[test]
fn an_account_that_cannot_be_read_keeps_the_vault() {
    let held = [
        open(1, &[1], &[1]),
        with(2, HeldRoots::Unknown("unreadable".into()), &[4]),
    ];
    assert_eq!(named(may_drop(&copy(&[1, 2]), &held)), [2]);
}
