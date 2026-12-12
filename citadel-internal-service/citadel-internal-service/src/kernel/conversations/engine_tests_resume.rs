//! A message saved but never handed to ILM: the agent ended between the two (outbound.rs
//! `send`: list as unsent, append, then transmit), and the next start sends it (requeue.rs
//! `hand_back`).

use super::command::{Envelope, Inbound};
use super::engine::{store, Engine};
use super::engine_fake::*;
use super::envelope::received;
use super::unsent::{mark_unsent, unsent};
use citadel_internal_service_types::{MessageStatus, MessageType};
use std::collections::HashSet;
use std::sync::atomic::Ordering;

/// What `send` has done when the agent ends before the hand-over: the id is on the unsent
/// list and the sender's row is saved, `Pending`. A row from the peer is only saved.
pub(super) async fn saved_only(agent: &FakeAgent, id: &str, from: u64, to: u64) {
    let envelope = Envelope {
        sender_cid: from,
        recipient_cid: to,
        message_id: id.into(),
        index: 1.0,
        reply_to: None,
        mentions: None,
        attachments: None,
        message_type: MessageType::Text,
        document_id: None,
        document_title: None,
        link_preview: None,
    };
    if from == ME {
        mark_unsent(&agent.kv, ME, PEER, id).await.unwrap();
    }
    let message = received(&envelope, format!("text of {id}"), 1.0);
    store(agent, ME)
        .append(PEER, &message, None, 1.0)
        .await
        .unwrap();
}

pub(super) fn resent_ids(agent: &FakeAgent) -> Vec<String> {
    agent
        .sent_commands()
        .into_iter()
        .filter_map(|c| match c {
            Inbound::Message { envelope, .. } => Some(envelope.message_id),
            _ => None,
        })
        .collect()
}

pub(super) fn ids(of: &[&str]) -> Vec<String> {
    of.iter().map(|s| s.to_string()).collect()
}

/// It is sent and marked sent; one ILM holds, and one from the peer, are left alone.
#[tokio::test]
async fn a_message_saved_but_never_handed_to_ilm_is_sent_at_the_next_start() {
    let agent = FakeAgent::with_window();
    let engine = Engine::default();
    saved_only(&agent, "cut", ME, PEER).await;
    saved_only(&agent, "queued", ME, PEER).await;
    saved_only(&agent, "theirs", PEER, ME).await;

    let held = HashSet::from(["queued".to_string()]);
    assert_eq!(engine.hand_back(&agent, ME, &held).await.unwrap(), 1);
    assert_eq!(resent_ids(&agent), ids(&["cut"]));
    assert_eq!(status_of(&agent, "cut").await, Some(MessageStatus::Sent));
    assert!(unsent(&agent.kv, ME, PEER).await.unwrap().is_empty());

    agent.sent.lock().clear();
    engine.hand_back(&agent, ME, &held).await.unwrap();
    assert!(resent_ids(&agent).is_empty(), "sent twice");
}

/// Several cut off over several reloads reach the peer in the order they were sent, each once.
#[tokio::test]
async fn older_and_newer_unsent_messages_reach_the_peer_in_order_once() {
    let agent = FakeAgent::with_window();
    let engine = Engine::default();
    for id in ["first", "second", "third"] {
        saved_only(&agent, id, ME, PEER).await;
    }
    engine.hand_back(&agent, ME, &HashSet::new()).await.unwrap();
    engine.hand_back(&agent, ME, &HashSet::new()).await.unwrap();
    assert_eq!(resent_ids(&agent), ids(&["first", "second", "third"]));
}

/// An older message ILM let go of and a later one never handed over reach ILM in the
/// conversation's order, whichever kind each is.
#[tokio::test]
async fn both_kinds_are_handed_back_in_the_conversations_order() {
    let agent = FakeAgent::with_window();
    let engine = Engine::default();
    saved_only(&agent, "older", ME, PEER).await;
    store(&agent, ME)
        .set_status(PEER, "older", MessageStatus::Sent, None)
        .await
        .unwrap();
    super::unsent::mark_handed(&agent.kv, ME, PEER, "older")
        .await
        .unwrap();
    saved_only(&agent, "cut", ME, PEER).await;

    engine.hand_back(&agent, ME, &HashSet::new()).await.unwrap();
    engine.hand_back(&agent, ME, &HashSet::new()).await.unwrap();
    assert_eq!(resent_ids(&agent), ids(&["older", "cut"]));
}

/// If it cannot be sent now, the sender is shown that, rather than a message that waits for ever.
#[tokio::test]
async fn one_that_cannot_be_sent_now_is_shown_as_failed() {
    let agent = FakeAgent::with_window();
    let engine = Engine::default();
    saved_only(&agent, "cut", ME, PEER).await;
    agent.link_down.store(true, Ordering::SeqCst);
    engine.hand_back(&agent, ME, &HashSet::new()).await.unwrap();
    assert_eq!(status_of(&agent, "cut").await, Some(MessageStatus::Failed));
    assert!(unsent(&agent.kv, ME, PEER).await.unwrap().is_empty());
}

/// A send under way when the list was read: it holds the lock, and by the time the hand-back
/// gets it the row is "sent" and ILM holds it, so it is not handed over a second time.
#[tokio::test]
async fn a_send_that_finishes_during_the_read_is_not_handed_over_again() {
    let agent = FakeAgent::with_window();
    let engine = Engine::default();
    saved_only(&agent, "live", ME, PEER).await;
    let finishing = async {
        let lock = engine.lock(ME, PEER).await;
        for _ in 0..50 {
            tokio::task::yield_now().await;
        }
        store(&agent, ME)
            .set_status(PEER, "live", MessageStatus::Sent, None)
            .await
            .unwrap();
        drop(lock);
    };
    let none = HashSet::new();
    let (handed, ()) = tokio::join!(engine.hand_back(&agent, ME, &none), finishing);
    assert_eq!(handed.unwrap(), 0);
    assert!(resent_ids(&agent).is_empty(), "handed to ILM twice");
}
