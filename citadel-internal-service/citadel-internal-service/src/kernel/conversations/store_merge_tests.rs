use super::*;
use crate::kernel::conversations::kv::ConversationKv;
use crate::kernel::conversations::store::MESSAGES_PER_PAGE;
use crate::kernel::conversations::store_lifecycle::forget_account;
use crate::kernel::conversations::two_agents::{heard, Agent, ME, PEER};

/// Messages said at `from`, `from` + 1, ...: one file of them, as the agent pages them.
async fn talk(agent: &Agent, from: usize, count: usize) {
    for at in from..from + count {
        agent.has(heard(&format!("{at:05}"), at as f64)).await;
    }
}

#[tokio::test]
async fn pages_stay_whole_and_only_those_that_change_are_written() {
    let (agent, browser) = (Agent::default(), Agent::default());
    talk(&agent, 0, 4 * MESSAGES_PER_PAGE + 10).await;
    talk(&browser, 1000, 60).await;
    let key = |number: usize| format!("{}_{number}", scoped(ME, PEER));
    let before = agent.0 .0.lock().clone();
    agent.takes(&browser, 5000.0).await;

    let records = records_of(&agent.store(), PEER).await.unwrap();
    let sizes: Vec<usize> = records.pages.iter().map(|p| p.messages.len()).collect();
    assert_eq!(sizes, [50, 50, 50, 50, 50, 20]);
    assert_eq!(records.metadata.unwrap().latest_page, 5);
    let after = agent.0 .0.lock().clone();
    for number in 0..4 {
        assert_eq!(before[&key(number)], after[&key(number)], "page {number}");
    }
    for page in &records.pages {
        let times = &page.page_timestamps;
        assert_eq!(times.min_timestamp, page.messages[0].timestamp);
        assert_eq!(times.max_timestamp, page.messages.last().unwrap().timestamp);
    }
}

#[tokio::test]
async fn an_older_message_goes_among_those_it_was_said_with() {
    let (agent, browser) = (Agent::default(), Agent::default());
    talk(&agent, 0, 120).await;
    browser.has(heard("between", 70.5)).await;
    agent.takes(&browser, 5000.0).await;
    let ids = agent.ids().await;
    assert_eq!(ids.len(), 121);
    assert_eq!(ids[70..73], ["00070", "between", "00071"]);
}

/// Deleting leaves short pages; refilling them can need fewer, and a page no record names must
/// not be left behind.
#[tokio::test]
async fn a_page_no_longer_needed_is_removed() {
    let (agent, browser) = (Agent::default(), Agent::default());
    talk(&agent, 0, 2 * MESSAGES_PER_PAGE + 1).await;
    for at in 0..40 {
        let id = format!("{at:05}");
        agent.store().remove(PEER, &id, 200.0).await.unwrap();
    }
    browser.has(heard("early", 45.5)).await;
    agent.takes(&browser, 5000.0).await;
    assert_eq!(agent.ids().await.len(), 62);
    assert_eq!(agent.metadata().await.unwrap().latest_page, 1);
    assert!(!agent
        .0
         .0
        .lock()
        .contains_key(&format!("{}_2", scoped(ME, PEER))));
}

#[tokio::test]
async fn an_agent_with_nothing_of_a_conversation_takes_it_whole() {
    let (agent, browser) = (Agent::default(), Agent::default());
    talk(&browser, 0, 130).await;
    agent.takes(&browser, 5000.0).await;
    assert_eq!(agent.all().await, browser.all().await);
    let (mine, theirs) = (agent.metadata().await, browser.metadata().await);
    let (mine, theirs) = (mine.unwrap(), theirs.unwrap());
    assert_eq!(mine.peer_username.as_deref(), Some("bob"));
    assert_eq!(mine.unread_count, theirs.unread_count);
}

#[tokio::test]
async fn an_accounts_conversations_go_with_it_and_no_others() {
    let agent = Agent::default();
    agent.has(heard("a", 1.0)).await;
    agent.store().remove(PEER, "a", 2.0).await.unwrap();
    let other = Store {
        kv: &agent.0,
        own: 10010,
    };
    let mut kept = heard("b", 1.0);
    kept.recipient_cid = 10010;
    let stored = other.append(PEER, &kept, None, 1.0);
    assert!(stored.await.unwrap().is_some());
    // What else each account keeps beside its conversations: its own go, the other's stay.
    let besides = |own: u64| {
        [
            crate::kernel::conversations::unsent::unsent_key(own, PEER),
            crate::kernel::conversations::requeue::requeue_marker(own),
            crate::kernel::conversations::requeue::pending_scan_marker(own),
            crate::kernel::conversations::requeue::pending_scan_progress(own),
            crate::kernel::conversations::engine::preferences_key(own),
        ]
    };
    for key in besides(ME).iter().chain(besides(10010).iter()) {
        agent.0.set(key, b"1".to_vec()).await.unwrap();
    }
    forget_account(&agent.0, ME).await.unwrap();
    assert!(agent.metadata().await.is_none());
    let left = agent.0 .0.lock().keys().cloned().collect::<Vec<_>>();
    let theirs = besides(10010);
    assert!(
        left.iter()
            .all(|key| key.starts_with("msgs_with_peer_10010_") || theirs.contains(key)),
        "{left:?}"
    );
    assert_eq!(left.len(), 2 + theirs.len());
}
