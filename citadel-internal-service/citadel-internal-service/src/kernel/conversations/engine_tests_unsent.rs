//! The unsent list (unsent.rs): what sending leaves on it, and what a start reads from it.

use super::engine::{store, Engine};
use super::engine_fake::*;
use super::engine_tests_resume::{ids, resent_ids, saved_only};
use super::kv::ConversationKv;
use super::requeue::requeue_marker;
use super::unsent::{mark_unsent, unsent};
use citadel_internal_service_types::MessageStatus;
use std::collections::HashSet;
use std::sync::atomic::Ordering;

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
    agent
        .kv
        .set(&requeue_marker(ME), b"1".to_vec())
        .await
        .unwrap();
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
    agent
        .kv
        .set(&requeue_marker(ME), b"1".to_vec())
        .await
        .unwrap();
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
