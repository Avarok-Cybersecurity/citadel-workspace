//! The installed agent goes on while what the browser's agent did cannot be read, because the
//! person chose to (the page's "Continue with the Citadel Agent"). No page copies from it meanwhile,
//! so nothing has it look at its own records until a later page gives back what the browser had.

use super::tests::*;
use super::*;
use citadel_internal_service_types::AccountRecordKey;
use citadel_internal_service_types::LeaseHolder::{InPageAgent, InstalledAgent};

const BOB: AccountRecordKey = AccountRecordKey::Account { cid: 8 };
const TAKE: LeaseIntent = LeaseIntent::TakeLease { ttl_ms: TTL };

/// What the page has the agent import where it cannot read the browser's lease.
fn nothing_known() -> AccountRecords {
    AccountRecords {
        lease: Some(WriterLease {
            holder: InPageAgent,
            generation: 0,
            expires_at_ms: 0,
        }),
        records: vec![],
        removed: None,
        settled: None,
        another: None,
    }
}

#[tokio::test]
async fn what_the_agent_did_alone_outlasts_what_the_browser_gives_back_later() {
    let (browser, browser_store) = side(InPageAgent);
    let (agent, agent_store) = side(InstalledAgent);
    browser.claim(1_000, TTL).await.unwrap();
    for key in [ALICE, BOB] {
        put(&browser_store, key, b"v1");
    }
    let handed = browser.export(None, 2_000).await.unwrap();
    agent.import(handed, TAKE, 2_000).await.unwrap();

    browser.claim(20_000, TTL).await.unwrap();
    for key in [ALICE, BOB] {
        put(&browser_store, key, b"the browser's, unread");
    }
    agent.import(nothing_known(), TAKE, 30_000).await.unwrap();
    put(&agent_store, ALICE, b"the agent's, alone");

    // While the agent runs them it takes neither; the browser goes on with one of them.
    let handed = browser.export(None, 40_000).await.unwrap();
    let (_, written) = agent.import(handed, TAKE, 40_000).await.unwrap();
    assert!(written.is_empty());
    browser.claim(60_000, TTL).await.unwrap();
    put(&browser_store, BOB, b"the browser's, later");

    let handed = browser.export(None, 61_000).await.unwrap();
    let (_, written) = agent.import(handed, TAKE, 61_000).await.unwrap();
    assert_eq!(written, vec![BOB], "only what the agent left alone");
    assert_eq!(
        held(&agent_store, ALICE).as_deref(),
        Some(&b"the agent's, alone"[..])
    );
}

/// What it wrote before the browser's agent took over is older than what that one did.
#[tokio::test]
async fn what_the_agent_did_before_the_browsers_is_still_the_older() {
    let (browser, browser_store) = side(InPageAgent);
    let (agent, agent_store) = side(InstalledAgent);
    agent.import(nothing_known(), TAKE, 1_000).await.unwrap();
    put(&agent_store, ALICE, b"before it stopped");
    browser.claim(20_000, TTL).await.unwrap();
    put(&browser_store, ALICE, b"the browser's, unread");
    agent.import(nothing_known(), TAKE, 30_000).await.unwrap();

    let handed = browser.export(None, 40_000).await.unwrap();
    let (_, written) = agent.import(handed, TAKE, 40_000).await.unwrap();
    assert!(written.is_empty(), "the agent runs it");
    browser.claim(60_000, TTL).await.unwrap();
    put(&browser_store, ALICE, b"the browser's, later");

    let handed = browser.export(None, 61_000).await.unwrap();
    let (_, written) = agent.import(handed, TAKE, 61_000).await.unwrap();
    assert_eq!(written, vec![ALICE]);
}

/// Both of the above, given to the agent while its lease runs.
#[tokio::test]
async fn what_the_browser_did_unread_replaces_nothing_the_agent_runs_and_is_still_there() {
    let (browser, browser_store) = side(InPageAgent);
    let (agent, agent_store) = side(InstalledAgent);
    agent.import(nothing_known(), TAKE, 1_000).await.unwrap();
    put(&agent_store, ALICE, b"before it stopped");
    put(&agent_store, BOB, b"before it stopped");
    browser.claim(20_000, TTL).await.unwrap();
    for key in [ALICE, BOB] {
        put(&browser_store, key, b"the browser's, unread");
    }
    agent.import(nothing_known(), TAKE, 30_000).await.unwrap();
    put(&agent_store, ALICE, b"the agent's, alone");

    let handed = browser.export(None, 40_000).await.unwrap();
    let (_, written) = agent.import(handed, TAKE, 40_000).await.unwrap();
    assert!(written.is_empty());
    let agents = |key| held(&agent_store, key).unwrap();
    assert_eq!(agents(ALICE), b"the agent's, alone");
    assert_eq!(agents(BOB), b"before it stopped");
    for key in [ALICE, BOB] {
        let browsers = held(&browser_store, key).unwrap();
        assert_eq!(browsers, b"the browser's, unread");
    }
}

/// The installed agent keeps a live session in memory alone: after a restart it has none, which is
/// not it having signed the account out.
#[tokio::test]
async fn a_session_the_agent_lost_in_a_restart_is_given_to_it_again() {
    let session = AccountRecordKey::KeptSession { cid: 7 };
    let (browser, browser_store) = side(InPageAgent);
    let (agent, agent_store) = side(InstalledAgent);
    browser.claim(1_000, TTL).await.unwrap();
    put(&browser_store, session, b"resume credential");
    put(&agent_store, ALICE, b"the account it is a session of");
    let handed = browser.export(None, 2_000).await.unwrap();
    agent.import(handed.clone(), TAKE, 2_000).await.unwrap();

    agent_store.loses(session);
    let (_, written) = agent.import(handed, TAKE, 3_000).await.unwrap();
    assert_eq!(written, vec![session]);
}

/// The same, given to an agent that does not have the account.
#[tokio::test]
async fn a_session_of_an_account_the_agent_does_not_have_stays_with_the_browser() {
    let session = AccountRecordKey::KeptSession { cid: 7 };
    let (browser, browser_store) = side(InPageAgent);
    let (agent, agent_store) = side(InstalledAgent);
    browser.claim(1_000, TTL).await.unwrap();
    put(&browser_store, session, b"resume credential");
    let handed = browser.export(None, 2_000).await.unwrap();
    for now_ms in [2_000, 3_000] {
        let (_, written) = agent.import(handed.clone(), TAKE, now_ms).await.unwrap();
        assert!(written.is_empty());
    }
    assert!(held(&agent_store, session).is_none());
    assert!(held(&browser_store, session).is_some());
}
