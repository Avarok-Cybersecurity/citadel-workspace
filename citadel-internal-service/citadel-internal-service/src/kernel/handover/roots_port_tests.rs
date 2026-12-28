//! What the installed agent lends, and when the browser lets its vault go, over real account
//! stores on both sides (roots_support.rs).

use super::super::reach::Reach;
use super::super::roots_support::{agent, Agent, Fault, OnDisk, TTL};
use super::*;
use crate::kernel::revfs_seed::rooted::openable;
use citadel_internal_service_types::AccountRecords;
use citadel_internal_service_types::LeaseHolder::{InPageAgent, InstalledAgent};

const ALICE: u64 = 7;
const BOB: u64 = 8;

fn kinds(records: &AccountRecords) -> Vec<AccountRecordKey> {
    records.records.iter().map(|record| record.key).collect()
}

/// An installed agent and a browser that both have `alice`, as an agent up to 0.15.38 left them:
/// each holds the other's vault keys, and the browser has a copy of the account.
async fn as_before(agent_roots: &[u8], browser_roots: &[u8]) -> (Agent, Agent) {
    let (installed, browser) = (agent(InstalledAgent).await, agent(InPageAgent).await);
    installed.has(ALICE, agent_roots).await;
    browser.has(ALICE, browser_roots).await;
    let theirs = installed.vault().keys().await.unwrap().encode();
    browser.vault().adopt(&theirs).await.unwrap();
    installed.takes_the_lease(1).await;
    (installed, browser)
}

#[tokio::test]
async fn a_lend_has_no_vault_and_nothing_an_earlier_copy_of_the_vault_opens() {
    let (installed, browser) = as_before(&[1, 2], &[1, 2]).await;
    let mut manifest = installed.side.manifest().await.unwrap();
    let left = citadel_internal_service_types::RecordGeneration { lease: 1, seq: 1 };
    manifest.written(AccountRecordKey::RevfsVault, left, None);
    installed.side.save(&manifest).await.unwrap();

    let (lent, left_out) = installed.lend(2).await.unwrap();

    assert!(left_out.is_empty());
    assert_eq!(
        kinds(&lent),
        [
            AccountRecordKey::FileKeys,
            AccountRecordKey::Account { cid: ALICE }
        ]
    );
    let record = lent.records[1].bytes.clone().unwrap();
    let record =
        super::super::roots_in_record::RootsInRecord::<citadel_sdk::prelude::StackedRatchet>::read(
            ALICE, record,
        )
        .unwrap();
    let opened = openable(browser.vault(), &record.entries, ALICE).await;
    assert!(opened.unwrap().is_none(), "the browser's vault opens it");
    assert_eq!(installed.opens(ALICE).await, [1, 2], "the agent still does");
}

#[tokio::test]
async fn a_browser_whose_roots_the_agent_holds_lets_its_vault_go_and_still_opens_its_files() {
    let (installed, browser) = as_before(&[1, 2], &[2, 1]).await;
    let (lent, _) = installed.lend(2).await.unwrap();
    let taken = browser.follows(lent, 3).await.unwrap();
    assert!(taken.kept_own.is_empty());
    assert_eq!(taken.holds, [ALICE]);
    assert!(!browser.has_a_vault().await);
    assert!(
        browser.opens(ALICE).await.is_empty(),
        "no root is left there"
    );
    for root in [1, 2] {
        assert!(browser.opens_files_of(ALICE, root).await);
    }
}

#[tokio::test]
async fn a_root_only_the_browser_has_is_kept_added_to_the_agent_and_only_then_let_go() {
    let (installed, browser) = as_before(&[1], &[3]).await;
    let (lent, _) = installed.lend(2).await.unwrap();
    let taken = browser.follows(lent, 3).await.unwrap();
    assert_eq!(taken.kept_own, [ALICE], "named, so the page gives it back");
    assert!(browser.has_a_vault().await);
    assert_eq!(browser.opens(ALICE).await, [3]);
    assert!(browser.opens_files_of(ALICE, 1).await);
    assert!(browser.opens_files_of(ALICE, 3).await);

    let own = browser
        .side
        .give(None, 4, &Reach::Every)
        .await
        .unwrap()
        .records;
    let _taken = installed.takes(own, 4).await;
    assert_eq!(
        installed.opens(ALICE).await,
        [1, 3],
        "its own stays current"
    );

    let (lent, _) = installed.lend(5).await.unwrap();
    let taken = browser.follows(lent, 6).await.unwrap();
    assert!(taken.kept_own.is_empty());
    assert!(!browser.has_a_vault().await);
    for root in [1, 3] {
        assert!(browser.opens_files_of(ALICE, root).await);
        assert!(installed.opens_files_of(ALICE, root).await);
    }
}

#[tokio::test]
async fn one_account_that_differs_keeps_the_vault_and_the_others_are_copied() {
    let (installed, browser) = as_before(&[1], &[1]).await;
    installed.has(BOB, &[5]).await;
    browser.has(BOB, &[6]).await;
    let (lent, _) = installed.lend(2).await.unwrap();
    let taken = browser.follows(lent, 3).await.unwrap();
    assert_eq!(taken.kept_own, [BOB]);
    assert!(browser.has_a_vault().await);
    assert_eq!(browser.opens(BOB).await, [6]);
    assert!(taken
        .written
        .contains(&AccountRecordKey::Account { cid: ALICE }));
}

#[tokio::test]
async fn file_keys_that_are_not_saved_or_read_back_wrong_keep_the_vault_and_the_roots() {
    for fault in [Fault::StopsAfter(0), Fault::FileKeysReadBackWrong] {
        let (installed, browser) = as_before(&[1], &[1]).await;
        let (lent, _) = installed.lend(2).await.unwrap();
        *browser.disk.fault.lock() = Some(fault);
        assert!(browser.follows(lent, 3).await.is_err(), "{fault:?}");
        assert!(browser.has_a_vault().await, "{fault:?}");
        assert_eq!(browser.opens(ALICE).await, [1], "{fault:?}");
    }
}

/// The browser stops at each write to the vault's store, and starts again from what is stored.
#[tokio::test]
async fn stopped_at_any_write_the_browser_still_opens_its_files_and_the_next_copy_ends_it() {
    for stop in 0..3 {
        let (installed, browser) = as_before(&[1, 2], &[1, 2]).await;
        let (lent, _) = installed.lend(2).await.unwrap();
        *browser.disk.fault.lock() = Some(Fault::StopsAfter(stop));
        let _stopped = browser.follows(lent, 3).await;
        *browser.disk.fault.lock() = None;

        let started = Vault::new(Arc::new(OnDisk(browser.disk.clone())));
        let own = openable(&started, &browser.accounts, ALICE).await.unwrap();
        let handed = started.file_keys().await.unwrap();
        assert!(
            own.is_some_and(|own| own.all().count() == 2) || handed.of(ALICE).len() == 2,
            "stopped after {stop} write(s), a file no longer opens"
        );

        let (lent, _) = installed.lend(4).await.unwrap();
        let _taken = browser.follows(lent, 5).await.unwrap();
        assert!(!browser.has_a_vault().await, "stopped after {stop}");
        assert!(browser.opens_files_of(ALICE, 2).await);
    }
}

#[tokio::test]
async fn an_account_whose_roots_do_not_open_is_named_and_left_out_and_the_browser_keeps_its_copy() {
    let (installed, browser) = as_before(&[1], &[1]).await;
    installed.has(BOB, &[5]).await;
    browser.has(BOB, &[5]).await;
    let (first, _) = installed.lend(2).await.unwrap();
    let _taken = browser.follows(first, 3).await.unwrap();

    use crate::kernel::revfs_seed::Entry;
    SeedRecords::store(&installed.accounts, BOB, Entry::Roots, vec![1, 2, 3])
        .await
        .unwrap();
    let (lent, left_out) = installed.lend(4).await.unwrap();
    assert_eq!(left_out, [BOB]);
    assert!(!kinds(&lent).contains(&AccountRecordKey::Account { cid: BOB }));
    let taken = browser.follows(lent, 5).await.unwrap();
    assert_eq!(taken.holds, [ALICE, BOB]);
    assert!(browser.opens_files_of(BOB, 5).await);
}

/// The installed agent lost its data, and the browser no longer has a vault.
#[tokio::test]
async fn an_agent_that_lost_its_data_opens_the_files_again_with_the_browsers_keys() {
    let (installed, browser) = as_before(&[1, 2], &[1, 2]).await;
    let (lent, _) = installed.lend(2).await.unwrap();
    let _taken = browser.follows(lent, 3).await.unwrap();

    let again = agent(InstalledAgent).await;
    let _lease = browser.side.claim(3 + 2 * TTL, TTL).await.unwrap();
    let given = browser
        .side
        .give(None, 4 + 2 * TTL, &Reach::Every)
        .await
        .unwrap()
        .records;
    let taken = again.takes(given, 4 + 2 * TTL).await;
    assert_eq!(taken.holds, [ALICE]);
    for root in [1, 2] {
        assert!(again.opens_files_of(ALICE, root).await);
    }
}

/// An agent up to 0.15.38 sends its vault and no file keys.
#[tokio::test]
async fn a_copy_from_an_older_agent_is_taken_and_no_root_goes_with_what_it_replaces() {
    let (installed, browser) = as_before(&[1], &[1, 2]).await;
    let (mut lent, _) = installed.lend(2).await.unwrap();
    lent.records
        .retain(|record| record.key != AccountRecordKey::FileKeys);
    let ring = installed.vault().keys().await.unwrap().encode().to_vec();
    lent.records.insert(
        0,
        citadel_internal_service_types::AccountRecord {
            key: AccountRecordKey::RevfsVault,
            generation: lent.records[0].generation,
            bytes: Some(ring),
        },
    );
    let taken = browser.follows(lent, 3).await.unwrap();
    assert_eq!(
        taken.kept_own,
        [ALICE],
        "it has a root the older agent dropped"
    );
    assert_eq!(browser.opens(ALICE).await, [1, 2]);
    assert!(browser.has_a_vault().await);
}
