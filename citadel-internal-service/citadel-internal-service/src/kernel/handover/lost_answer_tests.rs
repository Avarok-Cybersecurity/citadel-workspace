//! A hand-over cut in two: the installed agent took the accounts, and the page never heard that
//! it did (it was closed, or the connection was). The browser's agent goes on, and what it does
//! must come through the next hand-over.

use super::tests::*;
use super::*;
use citadel_internal_service_types::LeaseHolder::{InPageAgent, InstalledAgent};

#[tokio::test]
async fn what_the_browser_wrote_after_an_unheard_hand_over_wins_the_next_one() {
    let take = LeaseIntent::TakeLease { ttl_ms: TTL };
    let (browser, browser_store) = side(InPageAgent);
    let (agent, agent_store) = side(InstalledAgent);
    browser.claim(1_000, TTL).await.unwrap();
    put(&browser_store, ALICE, b"v1");
    let handed = browser.export(None, 2_000).await.unwrap();
    let (taken, _) = agent.import(handed, take, 2_000).await.unwrap();
    put(&agent_store, ALICE, b"written by an agent nobody watched");
    let _stamped = agent.export(Some(TTL), 2_500).await.unwrap();

    // While the agent runs the account, it answers and keeps its own.
    let again = browser.claim(3_000, TTL).await.unwrap();
    assert!(again.generation > taken.generation);
    put(&browser_store, ALICE, b"written in the browser meanwhile");
    let handed = browser.export(None, 4_000).await.unwrap();
    let (_, written) = agent.import(handed, take, 4_000).await.unwrap();
    assert!(written.is_empty());

    let _later = browser.claim(20_000, TTL).await.unwrap();
    put(&browser_store, ALICE, b"v2");
    let handed = browser.export(None, 21_000).await.unwrap();
    let (_, written) = agent.import(handed, take, 21_000).await.unwrap();
    assert_eq!(written, vec![ALICE]);
    assert_eq!(held(&agent_store, ALICE).as_deref(), Some(&b"v2"[..]));
}

/// The same, given to the agent while its lease runs and to no one after.
#[tokio::test]
async fn what_the_browser_wrote_does_not_replace_an_account_the_agent_runs_and_is_still_there() {
    let take = LeaseIntent::TakeLease { ttl_ms: TTL };
    let (browser, browser_store) = side(InPageAgent);
    let (agent, agent_store) = side(InstalledAgent);
    browser.claim(1_000, TTL).await.unwrap();
    put(&browser_store, ALICE, b"v1");
    let handed = browser.export(None, 2_000).await.unwrap();
    let _taken = agent.import(handed, take, 2_000).await.unwrap();
    put(&agent_store, ALICE, b"written by an agent nobody watched");
    let _stamped = agent.export(Some(TTL), 2_500).await.unwrap();

    let _again = browser.claim(3_000, TTL).await.unwrap();
    put(&browser_store, ALICE, b"v2");
    let handed = browser.export(None, 4_000).await.unwrap();
    let (_, written) = agent.import(handed, take, 4_000).await.unwrap();
    assert!(written.is_empty());
    let agents = held(&agent_store, ALICE).unwrap();
    assert_eq!(agents, b"written by an agent nobody watched");
    assert_eq!(held(&browser_store, ALICE).unwrap(), b"v2");
}
