//! A message we could not store must not be acknowledged as received.
//!
//! The receive path used to call `mark_received` FIRST — which persists
//! "(source, id) has arrived" — and only then store the message, logging and
//! dropping any store failure. No ACK is sent on that branch, so the sender
//! retransmits; but the retransmission then matched the mark, took the
//! duplicate branch, and WAS acked. The sender cleared the message from its
//! queue and the receiver never had it. One failed store meant permanent,
//! silent loss with the sender's UI showing "sent".
//!
//! Asserted through the wire, because the ACK is the thing that does the
//! damage: an ACK tells the sender it may stop retransmitting, so an ACK for a
//! message that was never stored is the exact moment the content is lost.

use intersession_layer_messaging::testing::test_queues;
use intersession_layer_messaging::testing::{Fault, FlakyBackend, InMemoryNetwork, TestMessage};
use intersession_layer_messaging::IlmOptions;
use intersession_layer_messaging::{InboundFrame, OutboundFrame};
use intersession_layer_messaging::{MessageMetadata, Payload, UnderlyingSessionTransport, ILM};
use std::time::Duration;

const LOCAL: usize = 0;
const ALICE: usize = 1;

/// Waits for an ACK addressed to Alice, ignoring the polls that also flow.
async fn next_ack(alice: &InMemoryNetwork<TestMessage>, within: Duration) -> Option<usize> {
    let deadline = std::time::Instant::now() + within;
    while std::time::Instant::now() < deadline {
        match citadel_io::tokio::time::timeout(Duration::from_millis(250), alice.next_message())
            .await
        {
            Ok(Some(InboundFrame {
                payload: Payload::Ack { message_id, .. },
                ..
            })) => return Some(message_id),
            Ok(Some(_)) => continue,
            Ok(None) => return None,
            Err(_) => continue,
        }
    }
    None
}

#[citadel_io::tokio::test]
async fn a_message_whose_store_failed_is_never_acknowledged() {
    let backend = FlakyBackend::new();
    let message = TestMessage::construct_from_parts(ALICE, LOCAL, 0, b"must not be lost".to_vec());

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
    .expect("construct ILM");

    // Alice's delivery arrives while our storage is failing.
    backend.arm(Fault::StoreInbound);
    alice
        .send_message(OutboundFrame::legacy(Payload::Message(message.clone())))
        .await
        .expect("alice sends");

    // It must not reach the application — there was nowhere to put it.
    assert!(
        citadel_io::tokio::time::timeout(Duration::from_secs(2), rx.recv())
            .await
            .is_err(),
        "a message that could not be stored must not be delivered"
    );

    // And crucially it must NOT be acknowledged. An ACK here tells Alice she
    // may stop retransmitting, which is the moment the content is lost.
    assert_eq!(
        next_ack(&alice, Duration::from_secs(3)).await,
        None,
        "acknowledging a message we failed to store tells the sender to drop it"
    );

    // Storage recovers and Alice retransmits, as she will while un-acked.
    backend.disarm(Fault::StoreInbound);
    alice
        .send_message(OutboundFrame::legacy(Payload::Message(message)))
        .await
        .expect("alice retransmits");

    let delivered = citadel_io::tokio::time::timeout(Duration::from_secs(10), rx.recv())
        .await
        .expect("retransmission delivered within deadline")
        .expect("channel open");
    assert_eq!(delivered.message_id(), 0);
    assert_eq!(delivered.source_id(), ALICE);

    assert_eq!(
        next_ack(&alice, Duration::from_secs(10)).await,
        Some(0),
        "once stored, the message must be acknowledged"
    );
}
