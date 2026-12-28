//! A browser's store with a vault and no stamp for file keys, as an agent of version 0.15.39
//! leaves it, while the installed agent holds the lease: what the browser has goes back whole.

use super::super::manifest::Manifest;
use super::super::reach::Reach;
use super::super::roots_support::{agent, Agent, TTL};
use super::*;
use citadel_internal_service_types::LeaseHolder::{InPageAgent, InstalledAgent};
use citadel_internal_service_types::{AccountRecords, HandoverRefusal, WriterLease};

const ALICE: u64 = 7;

/// The browser follows the installed agent's lease, and every record but the file keys is stamped.
async fn left_by_0_15_39(agent_roots: &[u8], browser_roots: &[u8]) -> (Agent, Agent) {
    let (installed, browser) = (agent(InstalledAgent).await, agent(InPageAgent).await);
    installed.has(ALICE, agent_roots).await;
    installed.takes_the_lease(1).await;
    browser.has(ALICE, browser_roots).await;
    let mut stored = browser.side.stored().await.unwrap();
    assert!(stored.remove(&AccountRecordKey::FileKeys).is_some());
    assert!(stored.contains_key(&AccountRecordKey::RevfsVault));
    let mut manifest = Manifest::default();
    manifest.lease = installed.side.lease().await.unwrap();
    manifest.note_kept(&stored);
    browser.side.save(&manifest).await.unwrap();
    (installed, browser)
}

async fn gives(browser: &Agent, now: u64) -> Result<AccountRecords, Refusal> {
    let given = browser.side.give(None, now, &Reach::Every).await?;
    Ok(given.records)
}

fn held_by_the_agent(lease: Option<WriterLease>) -> bool {
    lease.is_some_and(|held| held.holder == InstalledAgent)
}

#[tokio::test]
async fn the_browser_gives_its_account_back() {
    let (installed, browser) = left_by_0_15_39(&[1], &[1]).await;
    for now in [2, 3] {
        let given = gives(&browser, now).await.unwrap();
        assert!(held_by_the_agent(given.lease));
        let account = AccountRecordKey::Account { cid: ALICE };
        assert!(given.records.iter().any(|record| record.key == account));
        let taken = installed.takes(given, now).await;
        assert_eq!(taken.holds, [ALICE]);
    }
    assert_eq!(installed.opens(ALICE).await, [1]);
}

#[tokio::test]
async fn a_file_key_only_the_browser_has_is_added_to_the_agents() {
    let (installed, browser) = left_by_0_15_39(&[1], &[3]).await;
    let given = gives(&browser, 2).await.unwrap();
    installed.takes(given, 2).await;
    for root in [1, 3] {
        assert!(installed.opens_files_of(ALICE, root).await, "root {root}");
        let there = browser.opens_files_of(ALICE, root).await;
        assert_eq!(there, root == 3, "root {root} in the browser");
    }
}

/// File keys are only ever added, and are no second writer's; the account they are of is.
#[tokio::test]
async fn an_account_whose_roots_change_after_that_is_refused() {
    let (_installed, browser) = left_by_0_15_39(&[1], &[1]).await;
    gives(&browser, 2).await.unwrap();
    browser.set_roots(ALICE, &[4]).await;
    let (reason, why) = gives(&browser, 3 + TTL).await.unwrap_err();
    assert_eq!(reason, HandoverRefusal::TwoWriters);
    assert!(why.starts_with("Account"), "{why}");
}
