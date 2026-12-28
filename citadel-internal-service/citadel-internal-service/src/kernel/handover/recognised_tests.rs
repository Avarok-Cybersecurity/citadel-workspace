//! A copy of an account whose record is gone from here, over real account stores.

use super::super::known_accounts::{key_digest, Known};
use super::super::reach::Reach;
use super::super::roots_support::{agent, Agent, TTL};
use super::*;
use crate::kernel::conversations::store::own_prefix;
use citadel_internal_service_types::LeaseHolder::{InPageAgent, InstalledAgent};
use citadel_internal_service_types::{AccountRecords, LeaseIntent};

const ALICE: u64 = 7;
const BOB: u64 = 8;
const KEY: AccountRecordKey = AccountRecordKey::Account { cid: ALICE };

#[test]
fn a_secret_that_differs_or_data_nothing_vouches_for_refuses_a_copy() {
    use Word::{Decided, Secret, SomethingLeft};
    let cases: [(&[Word], bool); 8] = [
        (&[], true),
        (&[Secret(true), SomethingLeft], true),
        (&[Secret(true), Secret(false)], false),
        (&[Secret(false)], false),
        (&[SomethingLeft], false),
        (&[Decided(true), Secret(false), SomethingLeft], true),
        (&[Secret(true), Decided(false)], false),
        (&[Decided(false)], false),
    ];
    for (words, taken) in cases {
        assert_eq!(is_of_the_account(words), taken, "{words:?}");
    }
}

/// A browser with ALICE and BOB.
async fn browser(root: u8) -> Agent {
    let browser = agent(InPageAgent).await;
    browser.has(ALICE, &[root]).await;
    browser.has(BOB, &[3]).await;
    browser
}

async fn records(browser: &Agent) -> AccountRecords {
    browser
        .side
        .give(None, 1, &Reach::Every)
        .await
        .unwrap()
        .records
}

/// From a connection that has shown nothing.
async fn takes(installed: &Agent, browser: &Agent) -> (bool, bool, Vec<u64>) {
    let intent = LeaseIntent::TakeLease { ttl_ms: TTL };
    let nobody = Reach::Shown(BTreeSet::new());
    let records = records(browser).await;
    let taken = installed.side.take_in(records, intent, 2, &nobody).await;
    let here = |cid| installed.accounts.cid_is_registered(cid);
    let (alice, bob) = (here(ALICE).await.unwrap(), here(BOB).await.unwrap());
    (alice, bob, taken.unwrap().kept_own)
}

async fn said_something(installed: &Agent) {
    let kv = installed.accounts.ledger(AGENT);
    let key = format!("{}8", own_prefix(ALICE));
    kv.change(vec![(key, Some(b"hello".to_vec()))])
        .await
        .unwrap();
}

/// The file key of root `root`, kept here with no record of ALICE.
async fn keeps_the_key_of(installed: &Agent, root: u8) {
    let other = agent(InstalledAgent).await;
    other.has(ALICE, &[root]).await;
    let port = other.side.port(AccountRecordKey::FileKeys).unwrap();
    let keys = port.stored().await.unwrap();
    let port = installed.side.port(AccountRecordKey::FileKeys).unwrap();
    let bytes = keys[&AccountRecordKey::FileKeys].clone();
    let _sent = port
        .write(AccountRecordKey::FileKeys, Some(bytes))
        .await
        .unwrap();
}

#[tokio::test]
async fn what_was_said_is_not_given_to_a_record_that_only_has_the_number() {
    let (installed, browser) = (agent(InstalledAgent).await, browser(1).await);
    said_something(&installed).await;
    assert_eq!(
        takes(&installed, &browser).await,
        (false, true, vec![ALICE])
    );
    let kv = installed.accounts.ledger(AGENT);
    assert!(keeps_any_of(kv.as_ref(), ALICE).await.unwrap(), "it stays");
}

#[tokio::test]
async fn an_account_nothing_is_left_of_is_a_new_one() {
    let (installed, browser) = (agent(InstalledAgent).await, browser(1).await);
    assert_eq!(takes(&installed, &browser).await, (true, true, vec![]));
}

#[tokio::test]
async fn a_copy_with_the_file_keys_kept_here_brings_the_account_back_unasked() {
    let (installed, honest) = (agent(InstalledAgent).await, browser(1).await);
    keeps_the_key_of(&installed, 1).await;
    said_something(&installed).await;
    let another = browser(2).await;
    assert_eq!(
        takes(&installed, &another).await,
        (false, true, vec![ALICE])
    );
    assert!(takes(&installed, &honest).await.0);
    assert_eq!(installed.opens(ALICE).await, [1]);
}

#[tokio::test]
async fn only_a_copy_with_the_known_signing_key_takes_the_place_of_the_account() {
    let (installed, honest) = (agent(InstalledAgent).await, browser(1).await);
    said_something(&installed).await;
    let own = records(&honest).await;
    let own = RootsInRecord::<super::super::roots_support::R>::read(
        ALICE,
        sent(&own.records, KEY).unwrap().to_vec(),
    );
    let known = own.unwrap().known();
    assert!(known.key.is_some(), "the account has a signing key");
    let another = Known {
        key: Some(key_digest(b"another")),
        ..known.clone()
    };
    installed.known.note(ALICE, another).await.unwrap();
    assert_eq!(takes(&installed, &honest).await, (false, true, vec![ALICE]));
    installed.known.note(ALICE, known).await.unwrap();
    assert!(takes(&installed, &honest).await.0);
}

#[tokio::test]
async fn an_account_that_reads_is_remembered_and_forgotten_when_it_is_removed() {
    let installed = agent(InstalledAgent).await;
    installed.has(ALICE, &[1]).await;
    let _stored = installed.side.stored().await.unwrap();
    let known = installed.known.of(ALICE).await.unwrap().unwrap();
    assert!(known.server.is_some());
    installed.side.remove_account(ALICE).await.unwrap();
    assert_eq!(installed.known.of(ALICE).await.unwrap(), None);
}
