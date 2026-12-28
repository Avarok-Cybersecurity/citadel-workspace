//! What is left out of a hand-over, over real account stores (roots_support.rs).

use super::super::roots_support::{agent, Agent, TTL};
use super::*;
use crate::kernel::handover::Reach;
use citadel_internal_service_types::LeaseHolder::{InPageAgent, InstalledAgent};
use citadel_internal_service_types::{AccountRecord, RecordGeneration};
use citadel_sdk::prelude::BackendType;

pub(super) const ALICE: u64 = 7;
const BOB: u64 = 8;

fn account(cid: u64) -> AccountRecordKey {
    AccountRecordKey::Account { cid }
}

pub(super) fn book() -> RemovedAccounts {
    opened(&BackendType::InMemory)
}

fn opened(backend: &BackendType) -> RemovedAccounts {
    let removals = RemovedAccounts::default();
    removals.open(backend).unwrap();
    removals
}

fn session(cid: u64, bytes: &[u8]) -> AccountRecord {
    AccountRecord {
        key: AccountRecordKey::KeptSession { cid },
        generation: RecordGeneration { lease: 1, seq: 1 },
        bytes: Some(bytes.to_vec()),
    }
}

fn alone(session: AccountRecord) -> AccountRecords {
    AccountRecords {
        lease: None,
        records: vec![session],
        removed: None,
        settled: None,
        another: None,
    }
}

async fn given_by(agent: &Agent, now: u64) -> AccountRecords {
    let given = agent.side.give(None, now, &Reach::Every).await;
    given.unwrap().records
}

pub(super) async fn key_of(agent: &Agent, cid: u64) -> Vec<u8> {
    let account = agent.accounts.get_cnac_by_cid(cid).await.unwrap().unwrap();
    account.p2p_signing_key().unwrap().public_key()
}

/// Both have `ALICE`, each with its own key, and the browser has `BOB` besides.
pub(super) async fn apart() -> (Agent, Agent) {
    let (installed, browser) = (agent(InstalledAgent).await, agent(InPageAgent).await);
    installed.has(ALICE, &[1]).await;
    browser.has(ALICE, &[2]).await;
    browser.has(BOB, &[3]).await;
    (installed, browser)
}

#[tokio::test]
async fn all_of_the_other_goes_and_everything_else_stays() {
    let (installed, browser) = apart().await;
    let mut given = given_by(&browser, 1).await;
    given.records.push(session(ALICE, b"alices"));
    given.records.push(session(BOB, b"bobs"));
    let before: Vec<_> = given.records.iter().map(|one| one.key).collect();
    let others = book();
    let left = others.keep_apart(&installed.accounts, &mut given, InstalledAgent);
    assert_eq!(left.await, BTreeSet::from([ALICE]));

    let after: Vec<_> = given.records.iter().map(|one| one.key).collect();
    let stay = before.iter().filter(|key| of(**key) != Some(ALICE));
    assert_eq!(after, stay.copied().collect::<Vec<_>>());
    assert!(after.contains(&account(BOB)));

    let taken = installed.takes(given, 2).await;
    assert!(taken.written.contains(&account(BOB)));
    assert_eq!(key_of(&installed, BOB).await, key_of(&browser, BOB).await);
    assert!(installed.opens_files_of(BOB, 3).await);
    assert!(!installed.opens_files_of(ALICE, 2).await);
    assert!(others.has_another(ALICE).await.unwrap());
    assert!(!others.has_another(BOB).await.unwrap());
}

#[tokio::test]
async fn its_session_is_known_when_it_comes_alone_later() {
    let dir = tempfile::tempdir().unwrap();
    let backend = BackendType::Filesystem(dir.path().to_string_lossy().into_owned());
    let (installed, browser) = apart().await;
    let mut given = given_by(&browser, 1).await;
    given.records.push(session(ALICE, b"alices"));
    let first = opened(&backend);
    let _left = first
        .keep_apart(&installed.accounts, &mut given, InstalledAgent)
        .await;
    drop(first);

    let again = opened(&backend);
    for (bytes, stays) in [(b"alices".as_slice(), false), (b"the agents own", true)] {
        let mut sent = alone(session(ALICE, bytes));
        let left = again.keep_apart(&installed.accounts, &mut sent, InstalledAgent);
        assert!(left.await.is_empty());
        assert_eq!(!sent.records.is_empty(), stays, "{bytes:?}");
    }
}

#[tokio::test]
async fn one_with_the_same_key_at_another_server_is_another() {
    let (installed, browser) = (agent(InstalledAgent).await, agent(InPageAgent).await);
    installed.has(ALICE, &[1]).await;
    installed.takes_the_lease(1).await;
    let (copy, _) = installed.lend(2).await.unwrap();
    let _taken = browser.follows(copy, 3).await.unwrap();
    let _lease = browser.side.claim(10 * TTL, TTL).await.unwrap();
    let accounts = &installed.accounts;
    let left = |mut given: AccountRecords| async move {
        let others = book();
        let left = others.keep_apart(accounts, &mut given, InstalledAgent);
        left.await
    };
    assert!(left(given_by(&browser, 10 * TTL + 1).await)
        .await
        .is_empty());

    let moved = crate::kernel::server_host::store_in(&browser.accounts, ALICE, "other.example");
    moved.await.unwrap();
    assert_eq!(
        left(given_by(&browser, 10 * TTL + 2).await).await,
        BTreeSet::from([ALICE])
    );
}

/// The browser's side: what the next copy of the installed agent leaves alone there.
async fn left_alone(browser: &Agent, others: &RemovedAccounts, copy: AccountRecords) -> bool {
    let mut copy = copy;
    let left = others.keep_apart(&browser.accounts, &mut copy, InPageAgent);
    let left = left.await.contains(&ALICE);
    assert_eq!(
        copy.records.iter().any(|one| one.key == account(ALICE)),
        !left
    );
    let _taken = browser.follows(copy, 3).await.unwrap();
    left
}

#[tokio::test]
async fn a_browser_keeps_its_own_and_follows_the_key_it_was_given() {
    let (installed, browser) = (agent(InstalledAgent).await, agent(InPageAgent).await);
    installed.has(ALICE, &[1]).await;
    installed.takes_the_lease(1).await;
    let copy = || async { installed.lend(2).await.unwrap().0 };
    let others = book();
    assert!(!left_alone(&browser, &others, copy().await).await);
    // The account's key moved here from its first device, say: the agent's own change.
    installed.has(ALICE, &[1]).await;
    assert!(!left_alone(&browser, &others, copy().await).await);
    let key = key_of(&installed, ALICE).await;
    assert_eq!(key_of(&browser, ALICE).await, key);

    // It signs in by itself, where a key is drawn that no agent gave it.
    browser.has(ALICE, &[1]).await;
    let own = key_of(&browser, ALICE).await;
    assert!(left_alone(&browser, &others, copy().await).await);
    assert_eq!(key_of(&browser, ALICE).await, own);
    assert_eq!(key_of(&installed, ALICE).await, key);
}

#[tokio::test]
async fn a_browser_keeps_its_own_when_the_agents_is_removed() {
    for own in [true, false] {
        let (installed, browser) = (agent(InstalledAgent).await, agent(InPageAgent).await);
        let others = book();
        installed.has(ALICE, &[1]).await;
        installed.takes_the_lease(1).await;
        if own {
            browser.has(ALICE, &[2]).await;
        }
        let copy = installed.lend(2).await.unwrap().0;
        assert_eq!(left_alone(&browser, &others, copy).await, own);
        installed.side.remove_account(ALICE).await.unwrap();
        let copy = installed.lend(4).await.unwrap().0;
        let its = copy.records.iter().find(|one| one.key == account(ALICE));
        assert!(its.unwrap().bytes.is_none());
        assert_eq!(left_alone(&browser, &others, copy).await, own);
        assert_eq!(
            browser.accounts.cid_is_registered(ALICE).await.unwrap(),
            own
        );
    }
}

#[tokio::test]
async fn what_stays_here_is_the_newest_for_whoever_copies_it() {
    let (installed, browser) = apart().await;
    installed.takes_the_lease(1).await;
    let _lease = browser.side.claim(10 * TTL, TTL).await.unwrap();
    let theirs = given_by(&browser, 10 * TTL + 1).await;
    let generation = |records: &AccountRecords| {
        let one = records.records.iter().find(|one| one.key == account(ALICE));
        one.unwrap().generation
    };
    let mut given = theirs.clone();
    let others = book();
    let left = others.keep_apart(&installed.accounts, &mut given, InstalledAgent);
    let left = left.await;
    let _taken = installed.takes(given, 10 * TTL + 2).await;
    installed.side.stamp_anew(&left).await.unwrap();
    let ours = installed.lend(10 * TTL + 3).await.unwrap().0;
    assert!(generation(&ours) > generation(&theirs));
}

/// The mark goes with the version that made it: this one is the account that is here.
#[tokio::test]
async fn a_version_with_the_same_key_takes_the_mark_away() {
    let (installed, browser) = apart().await;
    let others = book();
    let mut made_up = given_by(&browser, 1).await;
    let _left = others
        .keep_apart(&installed.accounts, &mut made_up, InstalledAgent)
        .await;
    assert!(others.has_another(ALICE).await.unwrap());
    installed.takes_the_lease(2).await;
    let mut own = given_by(&installed, 3).await;
    let left = others.keep_apart(&installed.accounts, &mut own, InstalledAgent);
    assert_eq!(left.await, BTreeSet::new());
    assert!(!others.has_another(ALICE).await.unwrap());
}
