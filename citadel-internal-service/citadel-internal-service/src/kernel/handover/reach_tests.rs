use super::*;
use crate::kernel::handover::books::followed;
use crate::kernel::p2p_kex::standing::StandingBook;
use crate::kernel::revfs_seed::FileKey;
use citadel_internal_service_types::RecordGeneration;
use citadel_sdk::prelude::RevfsKey;
use zeroize::Zeroizing;
use AccountRecordKey::{
    Account, DeviceStandings, FileKeys as Keys, Identity, KeptSession, MailboxKey, PageValues,
    RevfsVault,
};

const ALICE: u64 = 7;
const BOB: u64 = 8;

fn keys(cids: &[u64]) -> Vec<u8> {
    let mut keys = FileKeys::default();
    for cid in cids {
        let key = RevfsKey::from_stored(Zeroizing::new([*cid as u8; 32]));
        keys.add(*cid, &[FileKey::of(&key, true)]);
    }
    keys.encode().unwrap().to_vec()
}

fn everything() -> Vec<AccountRecord> {
    let mut all = vec![
        (Identity, Some(b"person".to_vec())),
        (PageValues, Some(b"values".to_vec())),
        (RevfsVault, Some(b"vault".to_vec())),
        (Keys, Some(keys(&[ALICE, BOB]))),
        (
            DeviceStandings,
            Some(StandingBook::default().encode().unwrap()),
        ),
    ];
    for cid in [ALICE, BOB] {
        all.push((Account { cid }, Some(b"record".to_vec())));
        all.push((MailboxKey { cid }, Some(b"key".to_vec())));
        all.push((KeptSession { cid }, None));
    }
    all.into_iter()
        .map(|(key, bytes)| AccountRecord {
            key,
            generation: RecordGeneration { lease: 1, seq: 1 },
            bytes,
        })
        .collect()
}

fn lent(shown: &[u64]) -> (Vec<AccountRecord>, Vec<u64>) {
    let reach = Reach::Shown(shown.iter().copied().collect());
    narrowed(everything(), &BTreeSet::from([ALICE, BOB]), &reach).unwrap()
}

#[test]
fn with_every_account_shown_all_of_it_goes_as_it_is() {
    assert_eq!(lent(&[ALICE, BOB]), (everything(), vec![]));
}

#[test]
fn nothing_of_an_account_that_was_not_shown_goes_nor_what_is_of_all() {
    let (records, kept_back) = lent(&[ALICE]);
    assert_eq!(kept_back, [BOB]);
    let sent: BTreeSet<AccountRecordKey> = records.iter().map(|one| one.key).collect();
    let cid = ALICE;
    let alices = [
        Keys,
        DeviceStandings,
        Account { cid },
        MailboxKey { cid },
        KeptSession { cid },
    ];
    assert_eq!(sent, BTreeSet::from(alices));
    let file_keys = records.iter().find(|one| one.key == Keys).unwrap();
    assert_eq!(file_keys.bytes.as_ref(), Some(&keys(&[ALICE])));
}

#[test]
fn to_a_connection_that_shows_nothing_nothing_goes() {
    let (records, kept_back) = lent(&[]);
    assert_eq!(kept_back, [ALICE, BOB]);
    let of_an_account = |one: &AccountRecord| !matches!(one.key, Keys | DeviceStandings);
    assert!(!records.iter().any(of_an_account), "{records:?}");
    let file_keys = records.iter().find(|one| one.key == Keys).unwrap();
    assert_eq!(file_keys.bytes.as_ref(), Some(&keys(&[])));
}

#[test]
fn the_removal_of_an_account_goes_to_everyone() {
    let gone = AccountRecord {
        key: Account { cid: 9 },
        generation: RecordGeneration { lease: 1, seq: 2 },
        bytes: None,
    };
    let held = BTreeSet::from([ALICE]);
    let nobody = Reach::Shown(BTreeSet::new());
    let (records, _) = narrowed(vec![gone.clone()], &held, &nobody).unwrap();
    assert_eq!(records, [gone]);
}

#[test]
fn a_book_with_nothing_kept_here_is_followed_byte_for_byte() {
    let book = StandingBook::default().encode().unwrap();
    let named = BTreeSet::from([ALICE]);
    let followed = followed(DeviceStandings, Some(&book), &book, &named);
    assert_eq!(followed, Ok(book));
}

/// The kinds lent out of what an agent holding `held` has, by one that does not know who asks.
fn lent_to_anyone(held: &[u64], shown: &[u64], opened_the_identity: bool) -> Vec<AccountRecord> {
    let reach = Reach::ShownByAnyone {
        cids: shown.iter().copied().collect(),
        opened_the_identity,
    };
    let held: BTreeSet<u64> = held.iter().copied().collect();
    let mut records = everything();
    records.retain(|one| match one.key {
        Account { cid } | MailboxKey { cid } | KeptSession { cid } => held.contains(&cid),
        _ => true,
    });
    narrowed(records, &held, &reach).unwrap().0
}

fn of_all(records: &[AccountRecord]) -> BTreeSet<AccountRecordKey> {
    let of_all = |key: &AccountRecordKey| matches!(key, Identity | PageValues | RevfsVault);
    records.iter().map(|one| one.key).filter(of_all).collect()
}

#[test]
fn an_agent_that_does_not_know_who_asks_lends_the_shown_accounts_alone() {
    for opened in [false, true] {
        assert_eq!(
            lent_to_anyone(&[ALICE, BOB], &[ALICE], opened),
            lent(&[ALICE]).0
        );
        assert_eq!(lent_to_anyone(&[ALICE, BOB], &[], opened), lent(&[]).0);
    }
    let all = [ALICE, BOB];
    assert_eq!(lent_to_anyone(&all, &all, true), everything());
}

#[test]
fn it_lends_the_identity_only_where_its_passphrase_was_given() {
    let all = [ALICE, BOB];
    let without = of_all(&lent_to_anyone(&all, &all, false));
    assert_eq!(without, BTreeSet::from([PageValues, RevfsVault]));
    let with = of_all(&lent_to_anyone(&all, &all, true));
    assert_eq!(with, BTreeSet::from([Identity, PageValues, RevfsVault]));
}

/// Of no account, every one is shown by anybody.
#[test]
fn with_no_account_it_lends_nothing_to_who_did_not_open_the_identity() {
    assert_eq!(of_all(&lent_to_anyone(&[], &[], false)), BTreeSet::new());
    let opened = of_all(&lent_to_anyone(&[], &[], true));
    assert_eq!(opened, BTreeSet::from([Identity]));
}

#[test]
fn it_names_no_account_that_was_not_shown() {
    let shown = BTreeSet::from([ALICE]);
    let anyone = Reach::ShownByAnyone {
        cids: shown.clone(),
        opened_the_identity: true,
    };
    assert!(anyone.may_name(ALICE) && !anyone.may_name(BOB));
    assert!(Reach::Shown(shown).may_name(BOB));
}
