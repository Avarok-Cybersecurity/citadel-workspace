//! The timeline behind a contact disappearing after an update. The browser's copy of the account
//! predates the contact by weeks, because every mirror since then failed. The installed agent
//! restarts for the update, the page opens on the browser's agent in the gap (which claims the
//! lease on its weeks-old view of it and writes a counter), the person signs in on the installed
//! agent, and the page then gives the browser's copy back. Records are opaque here; the peer list
//! inside an account is kept by `adopt_account_record` on its own
//! (citadel_user/tests/an_adopted_record_keeps_the_peers_the_store_holds.rs).

use crate::kernel::handover::ports::RecordPort;
use crate::kernel::handover::side::tests::{held, put, side, MapPort, ALICE, TTL};
use crate::kernel::handover::side::HandoverSide;
use citadel_internal_service_types::AccountRecordKey;
use citadel_internal_service_types::LeaseHolder::{InPageAgent, InstalledAgent};
use citadel_internal_service_types::LeaseIntent;
use std::sync::Arc;

const TAKE: LeaseIntent = LeaseIntent::TakeLease { ttl_ms: TTL };
const SESSION: AccountRecordKey = AccountRecordKey::KeptSession { cid: 7 };
const GAP: u64 = 10_000_000;
const BACK: u64 = 10_050_000;
const GIVEN_BACK: u64 = 10_100_000;

/// Weeks ago the browser handed both records over; the agent then changed the account (the
/// contact). No mirror reaches the browser after this.
async fn weeks_ago() -> ((HandoverSide, Arc<MapPort>), (HandoverSide, Arc<MapPort>)) {
    let (browser, browser_store) = side(InPageAgent);
    let (agent, agent_store) = side(InstalledAgent);
    browser.claim(1_000, TTL).await.unwrap();
    put(&browser_store, ALICE, b"without the contact");
    put(&browser_store, SESSION, b"resume credential v1");
    let handed = browser.export(None, 2_000).await.unwrap();
    agent.import(handed, TAKE, 2_000).await.unwrap();
    put(&agent_store, ALICE, b"with the contact");
    ((browser, browser_store), (agent, agent_store))
}

/// The agent stops and starts: its sessions are in memory alone, so none comes back with it
/// (`restart_tests.rs` has the same with a port that says so).
async fn restarts(agent: &HandoverSide, store: &MapPort) {
    let _gone = store.write(SESSION, None).await.unwrap();
    agent.restarted(BACK).await.unwrap();
}

#[tokio::test]
async fn the_sign_in_after_a_restart_outranks_what_the_browser_did_in_the_gap() {
    let ((browser, browser_store), (agent, agent_store)) = weeks_ago().await;
    browser.claim(GAP, TTL).await.unwrap();
    put(
        &browser_store,
        ALICE,
        b"without the contact, counters moved",
    );
    agent.restarted(BACK).await.unwrap();
    put(&agent_store, ALICE, b"with the contact, after the sign-in");

    let handed = browser.export(None, GIVEN_BACK).await.unwrap();
    let (_, written) = agent.import(handed, TAKE, GIVEN_BACK).await.unwrap();
    assert!(
        !written.contains(&ALICE),
        "the browser's copy went over the sign-in"
    );
    assert_eq!(
        held(&agent_store, ALICE).as_deref(),
        Some(&b"with the contact, after the sign-in"[..])
    );
}

#[tokio::test]
async fn what_the_browser_did_in_the_gap_to_a_record_the_agent_left_alone_is_taken() {
    let ((browser, browser_store), (agent, agent_store)) = weeks_ago().await;
    browser.claim(GAP, TTL).await.unwrap();
    put(
        &browser_store,
        SESSION,
        b"resume credential v2, advanced in the gap",
    );
    restarts(&agent, &agent_store).await;

    let handed = browser.export(None, GIVEN_BACK).await.unwrap();
    let (_, written) = agent.import(handed, TAKE, GIVEN_BACK).await.unwrap();
    assert_eq!(
        written,
        vec![SESSION],
        "a restart stamped a record it did not change"
    );
    assert_eq!(
        held(&agent_store, SESSION).as_deref(),
        Some(&b"resume credential v2, advanced in the gap"[..])
    );
}

/// What the agent changed before it stopped is older than what the browser did in the gap.
#[tokio::test]
async fn what_the_agent_did_before_it_stopped_is_older_than_the_gap() {
    let ((browser, browser_store), (agent, agent_store)) = weeks_ago().await;
    put(
        &agent_store,
        SESSION,
        b"resume credential, before the update",
    );
    browser.claim(GAP, TTL).await.unwrap();
    put(&browser_store, SESSION, b"resume credential, in the gap");
    restarts(&agent, &agent_store).await;

    let handed = browser.export(None, GIVEN_BACK).await.unwrap();
    let (_, written) = agent.import(handed, TAKE, GIVEN_BACK).await.unwrap();
    assert_eq!(written, vec![SESSION]);
    assert_eq!(
        held(&agent_store, SESSION).as_deref(),
        Some(&b"resume credential, in the gap"[..])
    );
}

/// The browser's agent restarting holds nothing to go on under: it claims as it always did.
#[tokio::test]
async fn only_the_installed_agent_goes_on_under_a_new_lease() {
    let (browser, _store) = side(InPageAgent);
    browser.claim(1_000, TTL).await.unwrap();
    let before = browser.lease().await.unwrap();
    browser.restarted(GAP).await.unwrap();
    assert_eq!(browser.lease().await.unwrap(), before);
}

/// The browser's store follows the installed agent's mirrors. Holding a lease it claimed in the
/// gap, it refused every mirror under the older generation the installed agent only renewed;
/// after the restart, that generation is above the gap's, and the mirror lands.
#[tokio::test]
async fn a_browser_that_claimed_in_the_gap_follows_the_mirror_after_the_restart() {
    let ((browser, browser_store), (agent, _agent_store)) = weeks_ago().await;
    browser.claim(GAP, TTL).await.unwrap();
    agent.restarted(BACK).await.unwrap();

    let mirror = agent.export(Some(TTL), BACK + 1_000).await.unwrap();
    browser
        .import(mirror, LeaseIntent::FollowLease, BACK + 1_000)
        .await
        .expect("the mirror was refused");
    assert_eq!(
        browser.lease().await.unwrap().map(|lease| lease.holder),
        Some(InstalledAgent)
    );
    assert_eq!(
        held(&browser_store, ALICE).as_deref(),
        Some(&b"with the contact"[..])
    );
}
