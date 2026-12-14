//! What the conversation store does with what ILM tells it, a ring nobody answered, and the
//! one-time hand-back of messages an older ILM let go of.

use super::command::{self, Envelope, Inbound};
use super::engine::{store, Engine};
use super::engine_fake::*;
use super::kv::ConversationKv;
use super::requeue::requeue_marker;
use citadel_internal_service_types::{
    ConversationEventKind, MessageNotification, MessageStatus, MessageType,
};
use std::collections::HashSet;
use std::sync::atomic::Ordering;

fn fixture(name: &str) -> Vec<u8> {
    let dir = env!("CARGO_MANIFEST_DIR");
    std::fs::read(format!("{dir}/tests/fixtures/p2p_commands/{name}.cbor")).unwrap()
}

async fn sent(agent: &FakeAgent, engine: &Engine, text: &str) -> String {
    let message = engine
        .send(agent, ME, PEER, outgoing(text))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(message.status, MessageStatus::Sent);
    message.id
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

#[tokio::test]
async fn an_ilm_acknowledgement_marks_the_message_delivered() {
    let agent = FakeAgent::with_window();
    let engine = Engine::default();
    let id = sent(&agent, &engine, "Sup?").await;

    engine
        .acknowledged(&agent, ME, PEER, std::slice::from_ref(&id))
        .await
        .unwrap();

    assert_eq!(status_of(&agent, &id).await, Some(MessageStatus::Delivered));
    let announced = agent.events().into_iter().any(|(kind, message, _)| {
        kind == ConversationEventKind::Updated && message.as_deref() == Some(id.as_str())
    });
    assert!(announced, "the windows were not told");
    // A repeat, as ILM makes when a report was not taken, changes nothing.
    engine
        .acknowledged(&agent, ME, PEER, std::slice::from_ref(&id))
        .await
        .unwrap();
    assert_eq!(status_of(&agent, &id).await, Some(MessageStatus::Delivered));
}

async fn rung(windows: bool, rings: usize) -> Vec<(String, String, MessageType)> {
    let agent = FakeAgent::with_window();
    agent.windows.store(windows, Ordering::SeqCst);
    let engine = Engine::default();
    for _ in 0..rings {
        assert!(
            engine
                .delivered(&agent, from_peer(fixture("call-invite")))
                .await
        );
    }
    let Some(page) = store(&agent, ME).load_page(PEER, 0).await.unwrap() else {
        return Vec::new();
    };
    page.messages
        .into_iter()
        .map(|m| (m.id, m.content, m.message_type))
        .collect()
}

#[tokio::test]
async fn a_ring_with_no_window_open_is_kept_as_a_missed_call() {
    let kept = rung(false, 2).await;
    assert_eq!(
        kept,
        vec![(
            "missed-call-call-2".to_string(),
            "Missed video call from bob".to_string(),
            MessageType::SystemNotice
        )],
        "one record per call, however often it rang"
    );
}

#[tokio::test]
async fn a_ring_a_window_took_is_not_a_missed_call() {
    assert!(rung(true, 1).await.is_empty());
}

#[tokio::test]
async fn a_message_an_older_ilm_let_go_of_is_handed_back_once() {
    let agent = FakeAgent::with_window();
    let engine = Engine::default();
    let lost = sent(&agent, &engine, "Sup?").await;
    let held = sent(&agent, &engine, "123").await;
    let delivered = sent(&agent, &engine, "Message 456").await;
    engine
        .acknowledged(&agent, ME, PEER, &[delivered])
        .await
        .unwrap();
    agent.sent.lock().clear();

    let in_ilm: HashSet<String> = HashSet::from([held]);
    assert_eq!(engine.hand_back(&agent, ME, &in_ilm).await.unwrap(), 1);
    assert_eq!(
        resent_ids(&agent),
        vec![lost.clone()],
        "not exactly the lost one"
    );

    agent.sent.lock().clear();
    assert_eq!(
        engine.hand_back(&agent, ME, &HashSet::new()).await.unwrap(),
        0
    );
    assert!(agent.sent.lock().is_empty(), "the hand-back ran twice");
    assert!(agent.kv.get(&requeue_marker(ME)).await.unwrap().is_some());
}

#[tokio::test]
async fn a_copy_behind_many_newer_messages_is_still_stored_once() {
    let bob = FakeAgent::with_window();
    let engine = Engine::default();
    let from_alice = |id: String, index: f64| {
        let envelope = Envelope {
            sender_cid: PEER,
            recipient_cid: ME,
            message_id: id,
            index,
            reply_to: None,
            mentions: None,
            attachments: None,
            message_type: MessageType::Text,
            document_id: None,
            document_title: None,
            link_preview: None,
        };
        let message = command::messaging_layer(command::message_layer("x", index), &envelope);
        MessageNotification {
            message,
            cid: ME,
            peer_cid: PEER,
            request_id: None,
        }
    };
    engine.delivered(&bob, from_alice("old".into(), 1.0)).await;
    for i in 2..160 {
        engine
            .delivered(&bob, from_alice(format!("new-{i}"), i as f64))
            .await;
    }
    engine.delivered(&bob, from_alice("old".into(), 1.0)).await;
    let metadata = store(&bob, ME).load_metadata(PEER).await.unwrap().unwrap();
    assert_eq!(
        metadata.total_message_count, 159.0,
        "the old message was stored twice"
    );
}

/// What another of my devices sent to the peer: stored once, as mine, as sent. Control: record
/// it with the peer as sender (`sender_cid: to` in own_copy.rs) → it shows as the peer's.
#[tokio::test]
async fn a_copy_of_what_another_device_sent_is_stored_once_as_sent() {
    let agent = FakeAgent::with_window();
    let engine = Engine::default();
    let envelope = Envelope {
        sender_cid: ME,
        recipient_cid: PEER,
        message_id: "from-my-phone".into(),
        index: 1.0,
        reply_to: None,
        mentions: None,
        attachments: None,
        message_type: MessageType::Text,
        document_id: None,
        document_title: None,
        link_preview: None,
    };
    let copy = MessageNotification {
        message: command::messaging_layer(command::message_layer("Sup?", 1.0), &envelope),
        cid: ME,
        peer_cid: PEER,
        request_id: None,
    };
    assert!(engine.own_copy(&agent, ME, copy.clone()).await);
    assert!(engine.own_copy(&agent, ME, copy).await);
    let page = store(&agent, ME).load_page(PEER, 0).await.unwrap().unwrap();
    let kept: Vec<_> = page
        .messages
        .iter()
        .map(|m| (m.id.as_str(), m.sender_cid, m.status))
        .collect();
    assert_eq!(kept, vec![("from-my-phone", ME, MessageStatus::Sent)]);
    assert!(
        agent.sent.lock().is_empty() && agent.plain.lock().is_empty(),
        "a receipt went to the peer"
    );
}
