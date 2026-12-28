//! What is kept beside a running account, over real account stores (roots_support.rs).

use super::super::reach::Reach;
use super::super::roots_support::{agent, Agent, TTL};
use super::super::takeover::VALUES;
use super::*;
use citadel_internal_service_types::LeaseHolder::{InPageAgent, InstalledAgent};
use citadel_internal_service_types::{AccountRecordKey, AccountRecords, LeaseIntent};
use std::collections::BTreeSet;

const ALICE: u64 = 7;
const KEY: AccountRecordKey = AccountRecordKey::Account { cid: ALICE };
/// After the installed agent's lease, taken at 1.
const LATER: u64 = 1 + 2 * TTL;

/// The installed agent runs ALICE; a browser with a copy of her has gone on, with a root of its own.
async fn both() -> (Agent, Agent) {
    let (installed, browser) = (agent(InstalledAgent).await, agent(InPageAgent).await);
    installed.has(ALICE, &[1]).await;
    installed.takes_the_lease(1).await;
    let record = record(&installed).await;
    let adopted = browser.accounts.adopt_account_record(record).await;
    assert_eq!(adopted.unwrap(), ALICE);
    writes(&browser, "in the browser").await;
    browser.set_roots(ALICE, &[2]).await;
    let _lease = browser.side.claim(2, TTL).await.unwrap();
    (installed, browser)
}

async fn record(of: &Agent) -> Vec<u8> {
    let record = of.accounts.stored_account_record(ALICE).await;
    record.unwrap().unwrap()
}

async fn writes(agent: &Agent, value: &str) {
    let value = value.as_bytes().to_vec();
    let put = agent
        .accounts
        .store_byte_map_value(ALICE, 0, VALUES, "app:notes:said", value);
    let _before = put.await.unwrap();
}

async fn said(agent: &Agent) -> Option<Vec<u8>> {
    let said = agent
        .accounts
        .get_byte_map_value(ALICE, 0, VALUES, "app:notes:said");
    said.await.unwrap()
}

async fn given(browser: &Agent, now: u64) -> AccountRecords {
    let given = browser.side.give(None, now, &Reach::Every).await;
    given.unwrap().records
}

async fn beside(installed: &Agent) -> Vec<(Version, Zeroizing<Vec<u8>>)> {
    let opened = installed.set_by.opened(installed.vault(), ALICE).await;
    opened.unwrap()
}

#[tokio::test]
async fn a_browsers_version_is_kept_beside_a_running_account_and_can_take_its_place_later() {
    let (installed, browser) = both().await;
    let records = given(&browser, 3).await;
    let theirs = records.records.iter().find(|one| one.key == KEY);
    let theirs = theirs.unwrap().bytes.clone().unwrap();
    let taken = installed.takes(records.clone(), 3).await;
    assert!(!taken.written.contains(&KEY));
    assert_eq!(said(&installed).await, None, "the running one is as it was");
    let mut opens = installed.opens(ALICE).await;
    opens.sort_unstable();
    assert_eq!(opens, [1, 2], "and has the root only the browser had");

    let kept = beside(&installed).await;
    assert_eq!(kept.len(), 1);
    assert_eq!(kept[0], (Version::Browsers, Zeroizing::new(theirs)));

    let again = installed.takes(records, 4).await;
    assert!(!again.written.contains(&KEY));
    assert_eq!(
        beside(&installed).await.len(),
        1,
        "the same one is kept once"
    );

    let port = installed.side.port(KEY).unwrap();
    let put_back = port.write(KEY, Some(kept[0].1.to_vec())).await;
    assert!(put_back.unwrap().is_some());
    assert_eq!(said(&installed).await.unwrap(), b"in the browser");
    let mut opens = installed.opens(ALICE).await;
    opens.sort_unstable();
    assert_eq!(opens, [1, 2]);
}

#[tokio::test]
async fn nobody_without_the_account_adds_a_version_of_it() {
    let (installed, _browser) = both().await;
    let other = agent(InPageAgent).await;
    other.has(ALICE, &[9]).await;
    let _lease = other.side.claim(2, TTL).await.unwrap();
    let intent = LeaseIntent::TakeLease { ttl_ms: TTL };
    let nobody = Reach::Shown(BTreeSet::new());
    let records = given(&other, 3).await;
    let _taken = installed.side.take_in(records, intent, 3, &nobody).await;
    assert!(beside(&installed).await.is_empty());
    assert_eq!(installed.opens(ALICE).await, [1]);
}

#[tokio::test]
async fn where_there_is_no_room_the_new_one_is_not_kept_and_every_older_one_is() {
    let (installed, _browser) = both().await;
    let (set_by, vault) = (&installed.set_by, installed.vault());
    let add = |cid, version, record: Vec<u8>| async move {
        set_by.add(vault, cid, version, &record).await.unwrap()
    };
    for n in 0..MOST_OF_ONE {
        let added = add(ALICE, Version::Browsers, vec![n as u8]).await;
        assert_eq!(added, Added::Kept);
    }
    let one_more = add(ALICE, Version::Browsers, vec![99]).await;
    assert!(matches!(one_more, Added::NotKept(_)));
    assert_eq!(add(ALICE, Version::Browsers, vec![0]).await, Added::Held);
    let too_large = add(8, Version::Browsers, vec![0; LARGEST + 1]).await;
    assert!(matches!(too_large, Added::NotKept(_)));
    let kept = beside(&installed).await;
    let kept: Vec<u8> = kept.iter().map(|(_, record)| record[0]).collect();
    assert_eq!(kept, [0, 1, 2, 3]);
    assert_eq!(add(ALICE, Version::Replaced, vec![5]).await, Added::Kept);
}

#[tokio::test]
async fn a_page_is_answered_the_same_when_there_is_no_room() {
    let (installed, browser) = both().await;
    for n in 0..MOST_OF_ONE {
        let version = [n as u8];
        let add = installed
            .set_by
            .add(installed.vault(), ALICE, Version::Browsers, &version);
        assert_eq!(add.await.unwrap(), Added::Kept);
    }
    let records = given(&browser, 3).await;
    let taken = installed.takes(records, 3).await;
    assert_eq!(taken.holds, [ALICE]);
    assert_eq!(beside(&installed).await.len(), MOST_OF_ONE);
}

#[tokio::test]
async fn the_record_another_replaced_stays_until_the_account_signed_in() {
    let (installed, browser) = both().await;
    writes(&installed, "in the agent").await;
    let last_good = record(&installed).await;
    for now in [LATER, 3 * LATER] {
        let _lease = browser.side.claim(now, TTL).await.unwrap();
        writes(&browser, &format!("in the browser at {now}")).await;
        installed.side.restarted(now).await.unwrap();
        let records = given(&browser, now + 1).await;
        let taken = installed.takes(records, now + 1).await;
        assert!(taken.written.contains(&KEY));
    }
    let kept = beside(&installed).await;
    assert_eq!(kept, [(Version::Replaced, Zeroizing::new(last_good))]);

    installed.set_by.signed_in(ALICE).await;
    assert!(beside(&installed).await.is_empty());
}

#[tokio::test]
async fn an_account_that_is_removed_leaves_no_version_of_it() {
    let (installed, browser) = both().await;
    let records = given(&browser, 3).await;
    let _taken = installed.takes(records, 3).await;
    let bobs = installed
        .set_by
        .add(installed.vault(), 8, Version::Browsers, b"b");
    assert_eq!(bobs.await.unwrap(), Added::Kept);
    installed.side.remove_account(ALICE).await.unwrap();
    assert!(beside(&installed).await.is_empty());
    let bobs = installed.set_by.opened(installed.vault(), 8).await;
    assert_eq!(bobs.unwrap().len(), 1);
}

#[tokio::test]
async fn no_version_is_lent() {
    let (installed, browser) = both().await;
    let _taken = installed.takes(given(&browser, 3).await, 3).await;
    let (lent, _) = installed.lend(4).await.unwrap();
    let accounts = lent.records.iter().filter(|one| one.key == KEY);
    let accounts: Vec<_> = accounts.map(|one| one.bytes.clone().unwrap()).collect();
    assert_eq!(accounts, [record(&installed).await]);
}

#[path = "merge_beside_tests.rs"]
mod merge_beside;
