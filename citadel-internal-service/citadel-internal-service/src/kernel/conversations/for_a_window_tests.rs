//! Frames for a window when none is attached. Control: put back `io.publish(...) > 0` for
//! `None | Some(Inbound::ForAWindow)` in inbound.rs and the windowless cases fail.

use super::super::cbor::Value;
use super::super::engine_fake::{chat, from_peer, status_of, FakeAgent, ME};
use super::super::window_inbox::{load_index, INDEX_KEY};
use super::*;
use citadel_internal_service_types::MessageStatus;
use std::sync::atomic::Ordering;

fn command(kind: &str, document: &str) -> Vec<u8> {
    Value::object(vec![
        ("type", Value::text(kind)),
        (
            "payload",
            Value::object(vec![("document_id", Value::text(document))]),
        ),
    ])
    .encode()
}

fn cdoc_hello(document: &str) -> Vec<u8> {
    command("CdocChatSync", document)
}

fn windowless() -> FakeAgent {
    let agent = FakeAgent::with_window();
    agent.windows.store(false, Ordering::SeqCst);
    agent
}

/// The frames the windows were handed, in order.
fn handed(agent: &FakeAgent) -> Vec<Vec<u8>> {
    agent
        .published
        .lock()
        .iter()
        .filter_map(|r| match r {
            InternalServiceResponse::MessageNotification(n) => Some(n.message.clone()),
            _ => None,
        })
        .collect()
}

async fn waiting(agent: &FakeAgent) -> usize {
    load_index(agent.account.as_ref())
        .await
        .unwrap()
        .entries
        .len()
}

#[tokio::test]
async fn a_message_behind_a_document_sync_with_no_window_open_is_delivered() {
    let agent = windowless();
    let engine = Engine::default();
    // Taken: ILM acknowledges it and goes on to the frames behind it.
    assert!(engine.delivered(&agent, from_peer(cdoc_hello("d1"))).await);
    assert!(
        engine
            .delivered(&agent, from_peer(chat("m1", "Sup?")))
            .await
    );
    assert_eq!(
        status_of(&agent, "m1").await,
        Some(MessageStatus::Delivered)
    );
    let receipts = agent.plain_commands();
    assert!(
        receipts.iter().any(|c| matches!(c, super::super::command::Inbound::Ack { message_id, .. } if message_id == "m1")),
        "the sender is told it was delivered"
    );
    assert_eq!(waiting(&agent).await, 1, "the sync waits for a window");
}

#[tokio::test]
async fn unknown_and_unreadable_frames_are_kept_for_a_window_too() {
    let agent = windowless();
    let engine = Engine::default();
    assert!(
        engine
            .delivered(&agent, from_peer(command("SomethingNewer", "x")))
            .await
    );
    assert!(
        engine
            .delivered(&agent, from_peer(b"not a command".to_vec()))
            .await
    );
    assert_eq!(waiting(&agent).await, 2);
}

#[tokio::test]
async fn the_first_window_that_attaches_gets_what_waited_in_order_once() {
    let agent = windowless();
    let engine = Engine::default();
    let frames = [
        cdoc_hello("a"),
        command("SomethingNewer", "b"),
        cdoc_hello("c"),
    ];
    for frame in &frames {
        assert!(engine.delivered(&agent, from_peer(frame.clone())).await);
    }
    agent.published.lock().clear();
    agent.windows.store(true, Ordering::SeqCst);
    engine.window_attached(&agent, ME).await;
    assert_eq!(handed(&agent), frames.to_vec());
    assert_eq!(waiting(&agent).await, 0);
    assert!(
        agent
            .account
            .0
            .lock()
            .keys()
            .all(|k| !k.starts_with("agent:window_inbox")),
        "no record is left"
    );
    agent.published.lock().clear();
    engine.window_attached(&agent, ME).await;
    assert!(handed(&agent).is_empty(), "handed once");
}

#[tokio::test]
async fn a_frame_arriving_once_a_window_is_back_goes_after_those_that_waited() {
    let agent = windowless();
    let engine = Engine::default();
    assert!(engine.delivered(&agent, from_peer(cdoc_hello("old"))).await);
    agent.published.lock().clear();
    agent.windows.store(true, Ordering::SeqCst);
    assert!(engine.delivered(&agent, from_peer(cdoc_hello("new"))).await);
    assert_eq!(handed(&agent), vec![cdoc_hello("old"), cdoc_hello("new")]);
    assert_eq!(waiting(&agent).await, 0);
}

#[tokio::test]
async fn with_a_window_attached_nothing_is_kept() {
    let agent = FakeAgent::with_window();
    let engine = Engine::default();
    assert!(engine.delivered(&agent, from_peer(cdoc_hello("d"))).await);
    assert_eq!(handed(&agent), vec![cdoc_hello("d")]);
    assert!(agent.account.0.lock().get(INDEX_KEY).is_none());
}

#[tokio::test]
async fn what_waits_is_bounded_and_the_oldest_goes_first() {
    let agent = windowless();
    let engine = Engine::default();
    let frames = WINDOW_INBOX_LIMITS.per_peer_frames + 2;
    for i in 0..frames {
        let frame = cdoc_hello(&format!("d{i}"));
        assert!(engine.delivered(&agent, from_peer(frame)).await);
    }
    assert_eq!(waiting(&agent).await, WINDOW_INBOX_LIMITS.per_peer_frames);
    agent.published.lock().clear();
    agent.windows.store(true, Ordering::SeqCst);
    engine.window_attached(&agent, ME).await;
    let got = handed(&agent);
    assert_eq!(
        got.first(),
        Some(&cdoc_hello("d2")),
        "the two oldest were let go"
    );
    assert_eq!(got.last(), Some(&cdoc_hello(&format!("d{}", frames - 1))));
}

#[tokio::test]
async fn a_frame_too_large_to_keep_is_let_go_and_taken() {
    let agent = windowless();
    let engine = Engine::default();
    let huge = vec![0u8; (WINDOW_INBOX_LIMITS.per_peer_bytes + 1) as usize];
    assert!(engine.delivered(&agent, from_peer(huge)).await);
    assert_eq!(waiting(&agent).await, 0);
}

#[tokio::test]
async fn an_unreadable_store_leaves_the_frame_to_ilm() {
    let agent = windowless();
    let engine = Engine::default();
    // Records the agent cannot read: refused, so ILM delivers it again rather than losing it.
    agent
        .account
        .0
        .lock()
        .insert(INDEX_KEY.to_string(), vec![0xff; 3]);
    assert!(!engine.delivered(&agent, from_peer(cdoc_hello("d"))).await);
}
