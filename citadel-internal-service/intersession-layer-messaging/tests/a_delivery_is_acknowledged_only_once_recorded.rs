//! A delivered message is acknowledged only after the store has recorded the
//! delivery -- row removed and frontier advanced, in one commit.
//!
//! It used to be two writes with the ACK between them, and a failed frontier
//! write was logged and stepped over: the ACK went out, the sender dropped the
//! message, and the store still said it was undelivered. After a restart the
//! durable frontier sat one short, the sender's next id looked like a gap, and
//! with ordering strict nothing would ever fill it.
//!
//! The handoff to the application cannot be inside the commit, so a failed
//! commit means the message is handed over again: at least once, never lost.

use intersession_layer_messaging::testing::{
    test_queues, Fault, FlakyBackend, InMemoryNetwork, TestMessage,
};
use intersession_layer_messaging::{
    Backend, IlmOptions, InboundFrame, MessageMetadata, Payload, UnderlyingSessionTransport, ILM,
};
use std::time::Duration;

const LOCAL: usize = 0;
const ALICE: usize = 1;

/// The next ACK addressed to Alice within `within`, ignoring Polls.
async fn next_ack(alice: &InMemoryNetwork<TestMessage>, within: Duration) -> Option<usize> {
    let deadline = std::time::Instant::now() + within;
    while std::time::Instant::now() < deadline {
        let next =
            citadel_io::tokio::time::timeout(Duration::from_millis(100), alice.next_message())
                .await;
        if let Ok(Some(InboundFrame {
            payload: Payload::Ack { message_id, .. },
            ..
        })) = next
        {
            return Some(message_id);
        }
    }
    None
}

#[citadel_io::tokio::test]
async fn a_delivery_the_store_did_not_record_is_not_acknowledged() {
    let backend = FlakyBackend::<TestMessage>::new();
    let network = InMemoryNetwork::<TestMessage>::new();
    let alice = network.add_peer(ALICE).await;
    let local = network.add_peer(LOCAL).await;
    let (tx, mut rx) = citadel_io::tokio::sync::mpsc::unbounded_channel::<TestMessage>();
    let _ilm = ILM::new(
        backend.clone(),
        tx,
        local,
        IlmOptions::LEGACY,
        test_queues(),
    )
    .await
    .expect("ILM");

    backend.arm(Fault::CommitInbound);
    alice
        .send_to_peer(
            LOCAL,
            Payload::Message(TestMessage::construct_from_parts(
                ALICE,
                LOCAL,
                0,
                b"recorded or retried".to_vec(),
            )),
        )
        .await
        .expect("send");

    let handed_over = citadel_io::tokio::time::timeout(Duration::from_secs(5), rx.recv())
        .await
        .expect("handed to the application")
        .expect("inbox open");
    assert_eq!(handed_over.message_id(), 0);
    assert_eq!(
        next_ack(&alice, Duration::from_millis(1500)).await,
        None,
        "the message was acknowledged although the store never recorded its delivery"
    );
    assert_eq!(
        backend
            .inner
            .get_pending_inbound()
            .await
            .expect("read")
            .len(),
        1,
        "the row must stay until the commit succeeds"
    );

    backend.disarm(Fault::CommitInbound);
    assert_eq!(
        next_ack(&alice, Duration::from_secs(5)).await,
        Some(0),
        "once the store records it, the delivery must be acknowledged"
    );
    assert_eq!(
        backend
            .inner
            .get_pending_inbound()
            .await
            .expect("read")
            .len(),
        0
    );
    // Handed over again while the commit kept failing: at least once.
    assert!(rx.recv().await.is_some(), "the retry was not handed over");
}
