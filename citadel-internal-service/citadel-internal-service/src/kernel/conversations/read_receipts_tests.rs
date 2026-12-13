//! Receipts and the readiness answer leave on the live link only, outside ILM's capped queue, so
//! a lost one must cost nothing lasting: "delivered" comes from ILM's own acknowledgement, a read
//! receipt says "read up to here", and the newest one is said again whenever the link comes up.
//!
//! Controls: `to_peer` back for the delivery receipt in inbound.rs → the first case fails; the
//! single-message `set_status` back for a read receipt → the second; `repeat_last_read`
//! returning early → the third.

use super::super::command::{self, AckKind, Envelope, Inbound};
use super::super::engine::{save_preferences, Engine};
use super::super::engine_fake::*;
use citadel_internal_service_types::{AccountPreferences, MessageStatus, MessageType};

fn read_ack(id: &str) -> MessageNotificationBytes {
    command::ack(AckKind::Read, id, 9.0)
}
type MessageNotificationBytes = Vec<u8>;

fn layer_only(kind: &str) -> Vec<u8> {
    let envelope = Envelope {
        sender_cid: PEER,
        recipient_cid: ME,
        message_id: "c".into(),
        index: 0.0,
        reply_to: None,
        mentions: None,
        attachments: None,
        message_type: MessageType::Text,
        document_id: None,
        document_title: None,
        link_preview: None,
    };
    let layer =
        super::super::cbor::Value::object(vec![("type", super::super::cbor::Value::text(kind))]);
    command::messaging_layer(layer, &envelope)
}

fn check_state() -> Vec<u8> {
    layer_only("CheckState")
}

fn typing() -> Vec<u8> {
    layer_only("Typing")
}

#[tokio::test]
async fn receipts_and_the_readiness_answer_take_no_slot_in_the_queue() {
    let agent = FakeAgent::with_window();
    let engine = Engine::default();
    engine.delivered(&agent, from_peer(chat("m1", "hi"))).await;
    engine.delivered(&agent, from_peer(check_state())).await;
    engine.mark_read(&agent, ME, PEER).await.expect("marked");
    assert!(
        agent.sent_commands().is_empty(),
        "{:?}",
        agent.sent_commands()
    );
    let plain = agent.plain_commands();
    assert!(
        plain.contains(&Inbound::Ack {
            kind: AckKind::Delivered,
            message_id: "m1".into()
        }),
        "{plain:?}"
    );
    assert!(
        plain.contains(&Inbound::Ack {
            kind: AckKind::Read,
            message_id: "m1".into()
        }),
        "{plain:?}"
    );
    assert!(
        plain.contains(&Inbound::Ephemeral),
        "no CheckStateResponse: {plain:?}"
    );
}

#[tokio::test]
async fn a_read_receipt_marks_everything_before_it_read_too() {
    let agent = FakeAgent::with_window();
    let engine = Engine::default();
    let mut ids = Vec::new();
    for text in ["one", "two", "three"] {
        let sent = engine
            .send(&agent, ME, PEER, outgoing(text))
            .await
            .expect("sent");
        ids.push(sent.expect("stored").id);
    }
    // The receipts for "one" and "two" were lost on the way; only the newest arrived.
    engine.delivered(&agent, from_peer(read_ack(&ids[2]))).await;
    for id in &ids {
        assert_eq!(
            status_of(&agent, id).await,
            Some(MessageStatus::Read),
            "{id}"
        );
    }
}

#[tokio::test]
async fn the_newest_read_message_is_receipted_again_when_the_link_comes_up() {
    let agent = FakeAgent::with_window();
    let engine = Engine::default();
    engine
        .delivered(&agent, from_peer(chat("m1", "first")))
        .await;
    engine
        .delivered(&agent, from_peer(chat("m2", "second")))
        .await;
    engine.mark_read(&agent, ME, PEER).await.expect("marked");
    agent.plain.lock().clear();

    engine.repeat_last_read(&agent, ME, PEER).await;
    assert_eq!(
        agent.plain_commands(),
        vec![Inbound::Ack {
            kind: AckKind::Read,
            message_id: "m2".into()
        }]
    );
}

#[tokio::test]
async fn nothing_is_said_again_by_an_account_that_sends_no_read_receipts() {
    let agent = FakeAgent::with_window();
    let engine = Engine::default();
    engine
        .delivered(&agent, from_peer(chat("m1", "first")))
        .await;
    engine.mark_read(&agent, ME, PEER).await.expect("marked");
    let prefs = AccountPreferences {
        send_read_receipts: false,
        ..AccountPreferences::UI_DEFAULTS
    };
    save_preferences(&agent, ME, &prefs).await.expect("saved");
    agent.plain.lock().clear();
    engine.repeat_last_read(&agent, ME, PEER).await;
    assert!(agent.plain_commands().is_empty());
}

#[test]
fn what_the_agent_takes_when_it_arrives_outside_ilm() {
    assert!(command::plain_for_the_agent(&read_ack("x")));
    assert!(command::plain_for_the_agent(&check_state()));
    assert!(command::plain_for_the_agent(&typing()));
    assert!(!command::plain_for_the_agent(&chat("m1", "hi")));
    assert!(!command::plain_for_the_agent(b"not cbor"));
}
