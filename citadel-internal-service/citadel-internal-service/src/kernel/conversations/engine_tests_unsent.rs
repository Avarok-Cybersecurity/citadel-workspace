//! The unsent list (unsent.rs): what sending leaves on it, and what a start reads from it.

use super::engine::{store, Engine};
use super::engine_fake::*;
use super::engine_tests_resume::{ids, resent_ids, saved_only};
use super::kv::ConversationKv;
use super::requeue::{pending_scan_marker, pending_scan_progress, requeue_marker};
use super::unsent::{mark_unsent, unsent};
use citadel_internal_service_types::MessageStatus;
use std::collections::HashSet;
use std::sync::atomic::Ordering;

/// Both one-time reads of every page have run: only the list is read.
async fn upgraded(agent: &FakeAgent) {
    for key in [requeue_marker(ME), pending_scan_marker(ME)] {
        agent.kv.set(&key, b"1".to_vec()).await.unwrap();
    }
}

/// A send and a resend that finish take their message off the list, whatever the outcome.
#[tokio::test]
async fn a_finished_send_or_resend_leaves_nothing_on_the_list() {
    let agent = FakeAgent::with_window();
    let engine = Engine::default();
    let sent = engine
        .send(&agent, ME, PEER, outgoing("hello"))
        .await
        .unwrap()
        .unwrap();
    assert!(unsent(&agent.kv, ME, PEER).await.unwrap().is_empty());

    agent.link_down.store(true, Ordering::SeqCst);
    let failed = engine.send(&agent, ME, PEER, outgoing("not now")).await;
    assert!(failed.is_err());
    assert!(unsent(&agent.kv, ME, PEER).await.unwrap().is_empty());

    agent.link_down.store(false, Ordering::SeqCst);
    let (_, page, index) = store(&agent, ME)
        .find(PEER, &sent.id)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(page.messages[index].status, MessageStatus::Sent);
    let failed_id = page
        .messages
        .iter()
        .find(|m| m.status == MessageStatus::Failed)
        .map(|m| m.id.clone())
        .unwrap();
    engine.resend(&agent, ME, PEER, &failed_id).await.unwrap();
    assert!(unsent(&agent.kv, ME, PEER).await.unwrap().is_empty());
}

/// A resend of an old failed message, cut off: the row is pending pages back, and the list
/// finds it without reading the pages.
#[tokio::test]
async fn a_cut_off_resend_of_an_old_message_is_sent() {
    let agent = FakeAgent::with_window();
    upgraded(&agent).await;
    saved_only(&agent, "old", ME, PEER).await;
    for i in 0..60 {
        let id = format!("mine-{i}");
        saved_only(&agent, &id, ME, PEER).await;
        store(&agent, ME)
            .set_status(PEER, &id, MessageStatus::Delivered, None)
            .await
            .unwrap();
        super::unsent::mark_handed(&agent.kv, ME, PEER, &id)
            .await
            .unwrap();
    }
    let engine = Engine::default();
    engine.hand_back(&agent, ME, &HashSet::new()).await.unwrap();
    assert_eq!(resent_ids(&agent), ids(&["old"]));
}

/// A listed id whose row is gone, or no longer pending, is dropped from the list unsent.
#[tokio::test]
async fn a_stale_entry_is_dropped_without_a_send() {
    let agent = FakeAgent::with_window();
    upgraded(&agent).await;
    mark_unsent(&agent.kv, ME, PEER, "gone").await.unwrap();
    saved_only(&agent, "done", ME, PEER).await;
    store(&agent, ME)
        .set_status(PEER, "done", MessageStatus::Read, None)
        .await
        .unwrap();
    let engine = Engine::default();
    assert_eq!(
        engine.hand_back(&agent, ME, &HashSet::new()).await.unwrap(),
        0
    );
    assert!(resent_ids(&agent).is_empty());
    assert!(unsent(&agent.kv, ME, PEER).await.unwrap().is_empty());
}

/// Left pending by an agent from before the list, after 0.15.14 set the first marker: the
/// one-time read finds it, and the peer gets it once.
#[tokio::test]
async fn a_pending_message_from_before_the_list_is_sent_once() {
    let agent = FakeAgent::with_window();
    agent
        .kv
        .set(&requeue_marker(ME), b"1".to_vec())
        .await
        .unwrap();
    saved_only(&agent, "legacy", ME, PEER).await;
    super::unsent::mark_handed(&agent.kv, ME, PEER, "legacy")
        .await
        .unwrap();
    let engine = Engine::default();
    engine.hand_back(&agent, ME, &HashSet::new()).await.unwrap();
    engine.hand_back(&agent, ME, &HashSet::new()).await.unwrap();
    assert_eq!(resent_ids(&agent), ids(&["legacy"]));
    assert_eq!(status_of(&agent, "legacy").await, Some(MessageStatus::Sent));
}

/// Listed and held by ILM: handed over, then the agent ended. Recorded sent, not sent again.
#[tokio::test]
async fn a_listed_message_ilm_holds_is_recorded_sent() {
    let agent = FakeAgent::with_window();
    upgraded(&agent).await;
    saved_only(&agent, "held", ME, PEER).await;
    let engine = Engine::default();
    let held = HashSet::from(["held".to_string()]);
    assert_eq!(engine.hand_back(&agent, ME, &held).await.unwrap(), 0);
    assert!(resent_ids(&agent).is_empty());
    assert_eq!(status_of(&agent, "held").await, Some(MessageStatus::Sent));
    assert!(unsent(&agent.kv, ME, PEER).await.unwrap().is_empty());
}

/// The read for pending rows was cut short after PEER's conversation: the next start goes on
/// with the others, and records it all done once it has.
#[tokio::test]
async fn a_pending_read_cut_short_goes_on_where_it_stopped() {
    const OTHER: u64 = 3003;
    let agent = FakeAgent::with_window();
    agent
        .kv
        .set(&requeue_marker(ME), b"1".to_vec())
        .await
        .unwrap();
    agent
        .kv
        .set(&pending_scan_progress(ME), PEER.to_string().into_bytes())
        .await
        .unwrap();
    saved_only(&agent, "read-before", ME, PEER).await;
    super::unsent::mark_handed(&agent.kv, ME, PEER, "read-before")
        .await
        .unwrap();
    let mut other = store(&agent, ME)
        .find(PEER, "read-before")
        .await
        .unwrap()
        .unwrap()
        .1
        .messages[0]
        .clone();
    other.id = "not-read-yet".into();
    other.recipient_cid = OTHER;
    store(&agent, ME)
        .append(OTHER, &other, None, 1.0)
        .await
        .unwrap();

    let engine = Engine::default();
    engine.hand_back(&agent, ME, &HashSet::new()).await.unwrap();
    assert_eq!(resent_ids(&agent), ids(&["not-read-yet"]));
    assert!(agent
        .kv
        .get(&pending_scan_marker(ME))
        .await
        .unwrap()
        .is_some());
    assert!(agent
        .kv
        .get(&pending_scan_progress(ME))
        .await
        .unwrap()
        .is_none());
}

/// An agent whose list went with both markers: each start's read of every page finds the message.
#[tokio::test]
async fn a_pending_message_whose_list_and_markers_are_gone_is_handed_over_once() {
    let agent = FakeAgent::with_window();
    let engine = Engine::default();
    upgraded(&agent).await;
    saved_only(&agent, "waiting", ME, PEER).await;
    assert_eq!(unsent(&agent.kv, ME, PEER).await.unwrap(), ["waiting"]);
    for key in agent.kv.keys().await.unwrap() {
        if key.starts_with("ilm_") {
            agent.kv.delete(&key).await.unwrap();
        }
    }
    let held = HashSet::new();
    assert_eq!(engine.hand_back(&agent, ME, &held).await.unwrap(), 1);
    assert_eq!(resent_ids(&agent), ["waiting"]);
    let held = HashSet::from(["waiting".to_string()]);
    assert_eq!(engine.hand_back(&agent, ME, &held).await.unwrap(), 0);
    assert_eq!(resent_ids(&agent), ["waiting"]);
}
