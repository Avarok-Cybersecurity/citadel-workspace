//! What becomes of a sent message follows it to the account's other devices.

use super::command::{self, AckKind, Inbound};
use super::engine::Engine;
use super::engine_fake::*;
use citadel_internal_service_types::{MessageNotification, MessageStatus};

fn own_acks(agent: &FakeAgent) -> Vec<(u64, AckKind, String)> {
    agent
        .own_sent
        .lock()
        .iter()
        .filter_map(|(peer, bytes)| match command::read(bytes)? {
            Inbound::Ack { kind, message_id } => Some((*peer, kind, message_id)),
            _ => None,
        })
        .collect()
}

/// Control: drop the `status_to_own_devices` call in `Engine::acknowledged` → nothing is passed
/// on for the delivery; drop the one in `revision` → nothing for the read.
#[tokio::test]
async fn a_delivery_and_a_read_this_device_learns_go_to_the_other_devices() {
    let agent = FakeAgent::with_window();
    let engine = Engine::default();
    let id = engine
        .send(&agent, ME, PEER, outgoing("Sup?"))
        .await
        .unwrap()
        .unwrap()
        .id;

    engine
        .acknowledged(&agent, ME, PEER, std::slice::from_ref(&id))
        .await
        .unwrap();
    let read = command::ack(AckKind::Read, &id, 1.0);
    assert!(engine.delivered(&agent, from_peer(read)).await);
    // A repeat changes no status, so nothing more is passed on.
    engine
        .acknowledged(&agent, ME, PEER, std::slice::from_ref(&id))
        .await
        .unwrap();

    assert_eq!(
        own_acks(&agent),
        vec![
            (PEER, AckKind::Delivered, id.clone()),
            (PEER, AckKind::Read, id)
        ]
    );
}

/// Control: have `own_copy` drop an `Ack` (return before `own_status`) → the copy stays Sent.
#[tokio::test]
async fn another_devices_copy_takes_the_status_the_sender_learned() {
    let agent = FakeAgent::with_window();
    let engine = Engine::default();
    let copy = |bytes: Vec<u8>| MessageNotification {
        message: bytes,
        cid: ME,
        peer_cid: PEER,
        request_id: None,
    };
    let sent = chat("from-my-laptop", "Sup?");
    assert!(engine.own_copy(&agent, ME, copy(sent)).await);
    assert_eq!(
        status_of(&agent, "from-my-laptop").await,
        Some(MessageStatus::Sent)
    );
    for (kind, status) in [
        (AckKind::Delivered, MessageStatus::Delivered),
        (AckKind::Read, MessageStatus::Read),
    ] {
        let ack = command::ack(kind, "from-my-laptop", 1.0);
        assert!(engine.own_copy(&agent, ME, copy(ack)).await);
        assert_eq!(status_of(&agent, "from-my-laptop").await, Some(status));
    }
    assert!(agent.own_sent.lock().is_empty(), "passed on again");
}

/// ILM reports a delivery while it holds its fan-out record, and telling the other devices
/// queues into that record. The report returns, and the telling waits for the record.
/// Control: await `status_for_own_devices` inline in `Engine::acknowledged` → the report never
/// returns.
#[tokio::test]
async fn a_delivery_report_returns_while_ilm_holds_its_record() {
    let agent = FakeAgent::with_window();
    let engine = Engine::default();
    let id = engine
        .send(&agent, ME, PEER, outgoing("Sup?"))
        .await
        .unwrap()
        .unwrap()
        .id;

    let held = agent.ilm_record.clone().lock_owned().await;
    tokio::time::timeout(
        std::time::Duration::from_secs(5),
        engine.acknowledged(&agent, ME, PEER, std::slice::from_ref(&id)),
    )
    .await
    .expect("the report waited on the record ILM holds while it reports")
    .unwrap();
    assert_eq!(own_acks(&agent), vec![(PEER, AckKind::Delivered, id)]);
    drop(held);
}
