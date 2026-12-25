//! What the installed agent takes of a browser's accounts, over real account stores on both sides
//! (roots_support.rs). The rules one by one are take_rules_tests.rs.

use super::super::roots_support::{agent, Agent, TTL};
use super::*;
use citadel_internal_service_types::HandoverRefusalDetail;
use citadel_internal_service_types::LeaseHolder::{InPageAgent, InstalledAgent};

const ALICE: u64 = 7;
const BOB: u64 = 8;
const KEY: AccountRecordKey = AccountRecordKey::Account { cid: ALICE };
const LAPSED: u64 = 10 + 2 * TTL;

impl Agent {
    async fn signing_key(&self, cid: u64) -> Vec<u8> {
        let account = self.accounts.get_cnac_by_cid(cid).await.unwrap().unwrap();
        account.p2p_signing_key().unwrap().public_key()
    }

    /// The browser goes on by itself, writes something in `cid`, and gives what it has.
    async fn went_on(&self, cid: u64) -> AccountRecords {
        let _lease = self.side.claim(LAPSED, TTL).await.unwrap();
        let wrote = self
            .accounts
            .store_byte_map_value(cid, 0, "chat", "said", b"hi".to_vec());
        let _none = wrote.await.unwrap();
        self.side
            .give(None, LAPSED + 1, &Reach::Every)
            .await
            .unwrap()
            .records
    }

    async fn said(&self, cid: u64) -> Option<Vec<u8>> {
        let read = self.accounts.get_byte_map_value(cid, 0, "chat", "said");
        read.await.unwrap()
    }
}

/// An installed agent that runs `ALICE`, and a browser with its copy.
async fn lent() -> (Agent, Agent) {
    let (installed, browser) = (agent(InstalledAgent).await, agent(InPageAgent).await);
    installed.has(ALICE, &[1]).await;
    installed.takes_the_lease(1).await;
    let (copy, _) = installed.lend(2).await.unwrap();
    let _taken = browser.follows(copy, 3).await.unwrap();
    (installed, browser)
}

#[tokio::test]
async fn what_the_browser_did_while_the_agent_was_away_is_taken() {
    let (installed, browser) = lent().await;
    let taken = installed
        .takes(browser.went_on(ALICE).await, LAPSED + 2)
        .await;
    assert!(taken.written.contains(&KEY), "{:?}", taken.written);
    assert_eq!(installed.said(ALICE).await.as_deref(), Some(&b"hi"[..]));
    assert_eq!(installed.opens(ALICE).await, [1], "with its own root still");
}

#[tokio::test]
async fn an_account_made_up_under_the_same_number_refuses_all_and_changes_nothing() {
    let (installed, browser) = lent().await;
    let before = installed.signing_key(ALICE).await;
    browser.has(ALICE, &[9]).await;
    browser.has(BOB, &[9]).await;
    let given = browser.went_on(ALICE).await;
    let take = LeaseIntent::TakeLease { ttl_ms: TTL };
    let refused = installed
        .side
        .take_in(given, take, LAPSED + 2, &Reach::Every)
        .await
        .unwrap_err();
    assert_eq!(refused.detail, Some(HandoverRefusalDetail::AccountDiffers));
    assert_eq!(installed.signing_key(ALICE).await, before);
    assert!(!installed.accounts.cid_is_registered(BOB).await.unwrap());
    let lease = installed.side.lease().await.unwrap().unwrap();
    assert!(
        lease.expires_at_ms < LAPSED,
        "the browser goes on running them"
    );
}

#[tokio::test]
async fn while_the_agent_runs_its_accounts_nothing_takes_their_place_and_the_copy_is_mended() {
    let (installed, browser) = lent().await;
    let before = installed.signing_key(ALICE).await;
    browser.has(ALICE, &[9]).await;
    browser.has(BOB, &[5]).await;
    let given = browser.went_on(ALICE).await;
    let (_renewed, _) = installed.lend(LAPSED).await.unwrap();
    let taken = installed.takes(given, LAPSED + 2).await;
    assert!(!taken.written.contains(&KEY));
    assert_eq!(installed.signing_key(ALICE).await, before);
    assert_eq!(taken.holds, [ALICE, BOB], "a new account is added");

    let (copy, _) = installed.lend(LAPSED + 3).await.unwrap();
    let mended = browser.follows(copy, LAPSED + 4).await.unwrap();
    assert!(
        mended.written.contains(&KEY),
        "the agent's is the newer again"
    );
    assert_eq!(browser.signing_key(ALICE).await, before);
}

#[tokio::test]
async fn an_account_removed_in_the_browser_alone_stays_and_comes_back_there() {
    let (installed, browser) = lent().await;
    let _lease = browser.side.claim(LAPSED, TTL).await.unwrap();
    browser.side.remove_account(ALICE).await.unwrap();
    let given = browser
        .side
        .give(None, LAPSED + 1, &Reach::Every)
        .await
        .unwrap()
        .records;
    let taken = installed.takes(given, LAPSED + 2).await;
    assert_eq!(taken.holds, [ALICE]);
    let (copy, _) = installed.lend(LAPSED + 3).await.unwrap();
    let back = browser.follows(copy, LAPSED + 4).await.unwrap();
    assert_eq!(back.holds, [ALICE]);
}

#[tokio::test]
async fn the_installed_agent_never_follows_a_page() {
    let (installed, browser) = lent().await;
    let given = browser.went_on(ALICE).await;
    let refused = installed.follows(given, LAPSED + 2).await.unwrap_err();
    assert_eq!(refused.refusal.0, HandoverRefusal::LeaseHeld);
    assert_eq!(installed.said(ALICE).await, None);
}

/// What someone who has shown nothing gives, made of a real copy with `ALICE`'s key changed.
async fn made_up(browser: &Agent) -> AccountRecords {
    let other = agent(InPageAgent).await;
    other.has(ALICE, &[9]).await;
    let mut given = browser.went_on(ALICE).await;
    let theirs = other
        .side
        .give(None, 1, &Reach::Every)
        .await
        .unwrap()
        .records;
    for record in &mut given.records {
        let own = theirs.records.iter().find(|one| one.key == record.key);
        record.bytes = own.and_then(|one| one.bytes.clone());
    }
    given
}

const NOBODY: Reach = Reach::Shown(BTreeSet::new());

#[tokio::test]
async fn a_key_or_a_root_from_someone_without_the_account_changes_nothing() {
    let (installed, browser) = lent().await;
    let take = LeaseIntent::TakeLease { ttl_ms: TTL };
    let taken = (installed.side)
        .take_in(made_up(&browser).await, take, 3, &NOBODY)
        .await
        .unwrap();
    assert!(!taken.written.contains(&KEY), "{:?}", taken.written);
    assert_eq!(installed.opens(ALICE).await, [1]);
    assert!(!installed.opens_files_of(ALICE, 9).await);
}

#[tokio::test]
async fn a_copy_of_the_account_shows_itself() {
    let (installed, browser) = lent().await;
    let take = LeaseIntent::TakeLease { ttl_ms: TTL };
    let given = browser.went_on(ALICE).await;
    let taken = installed
        .side
        .take_in(given, take, LAPSED + 2, &NOBODY)
        .await;
    assert!(taken.unwrap().written.contains(&KEY));
    assert_eq!(installed.said(ALICE).await.as_deref(), Some(&b"hi"[..]));
}

#[tokio::test]
async fn what_is_lent_grows_with_what_is_shown_and_nothing_goes_missing() {
    let (installed, browser) = (agent(InstalledAgent).await, agent(InPageAgent).await);
    installed.has(ALICE, &[1]).await;
    installed.has(BOB, &[2]).await;
    installed.takes_the_lease(1).await;
    let lend = |cids: &[u64], now| {
        let reach = Reach::Shown(cids.iter().copied().collect());
        let side = &installed.side;
        async move { side.give(Some(TTL), now, &reach).await.unwrap() }
    };

    let alices = lend(&[ALICE], 2).await;
    assert_eq!(alices.not_proved, [BOB]);
    let _taken = browser.follows(alices.records, 3).await.unwrap();
    assert!(browser.opens_files_of(ALICE, 1).await);
    assert!(!browser.opens_files_of(BOB, 2).await);
    assert!(!browser.accounts.cid_is_registered(BOB).await.unwrap());

    // Nothing was written in between, so every record is the same write as before.
    let both = lend(&[ALICE, BOB], 4).await;
    assert!(both.not_proved.is_empty());
    let _taken = browser.follows(both.records, 5).await.unwrap();
    assert!(browser.opens_files_of(BOB, 2).await);

    let bobs = lend(&[BOB], 6).await;
    let _taken = browser.follows(bobs.records, 7).await.unwrap();
    assert!(browser.opens_files_of(ALICE, 1).await, "kept as it was");
    assert!(browser.accounts.cid_is_registered(ALICE).await.unwrap());
}

#[path = "several_accounts_tests.rs"]
mod several_accounts;

#[path = "own_key_tests.rs"]
mod own_key;

#[path = "ran_on_tests.rs"]
mod ran_on;

#[path = "standing_kept_tests.rs"]
mod standing_kept;
