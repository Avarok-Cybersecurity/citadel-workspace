//! A message saved but never handed to ILM: the agent ended between the two (outbound.rs
//! `send`: append, then transmit), and the next start sends it (requeue.rs `resume_pending`).

use super::command::{Envelope, Inbound};
use super::engine::{store, Engine};
use super::engine_fake::*;
use super::envelope::received;
use citadel_internal_service_types::{MessageStatus, MessageType};
use std::collections::HashSet;
use std::sync::atomic::Ordering;

/// What `send` saves before it hands the message over: the sender's own row, `Pending`.
async fn saved_only(agent: &FakeAgent, id: &str, from: u64, to: u64) {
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
    };
    let message = received(&envelope, format!("text of {id}"), 1.0);
    store(agent, ME)
        .append(PEER, &message, None, 1.0)
        .await
        .unwrap();
}

fn resent_ids(agent: &FakeAgent) -> Vec<String> {
    agent
        .sent_commands()
        .into_iter()
        .filter_map(|c| match c {
            Inbound::Message { envelope, .. } => Some(envelope.message_id),
            _ => None,
        })
        .collect()
}

/// It is sent and marked sent; one ILM holds, and one from the peer, are left alone.
#[tokio::test]
async fn a_message_saved_but_never_handed_to_ilm_is_sent_at_the_next_start() {
    let agent = FakeAgent::with_window();
    let engine = Engine::default();
    saved_only(&agent, "cut", ME, PEER).await;
    saved_only(&agent, "queued", ME, PEER).await;
    saved_only(&agent, "theirs", PEER, ME).await;

    let mut held = HashSet::from(["queued".to_string()]);
    assert_eq!(
        engine.resume_pending(&agent, ME, &mut held).await.unwrap(),
        1
    );
    assert_eq!(resent_ids(&agent), vec!["cut".to_string()]);
    assert_eq!(status_of(&agent, "cut").await, Some(MessageStatus::Sent));
    assert!(
        held.contains("cut"),
        "the hand-back after it would send it again"
    );

    agent.sent.lock().clear();
    engine.resume_pending(&agent, ME, &mut held).await.unwrap();
    assert!(resent_ids(&agent).is_empty(), "sent twice");
}

/// If it cannot be sent now, the sender is shown that, rather than a message that waits for ever.
#[tokio::test]
async fn one_that_cannot_be_sent_now_is_shown_as_failed() {
    let agent = FakeAgent::with_window();
    let engine = Engine::default();
    saved_only(&agent, "cut", ME, PEER).await;
    agent.link_down.store(true, Ordering::SeqCst);
    engine
        .resume_pending(&agent, ME, &mut HashSet::new())
        .await
        .unwrap();
    assert_eq!(status_of(&agent, "cut").await, Some(MessageStatus::Failed));
}
