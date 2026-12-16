//! A peer whose frontier is past messages this node never sent receives them.
//!
//! A Poll's frontier is taken as an implicit cumulative ACK, and an ACK clears
//! every queued row at or below it. When the frontier was reached under a
//! numbering this node no longer follows, that cleared messages nobody had
//! received: shown sent, never delivered, and nothing said so. Now such rows are
//! renumbered past the frontier and sent, in order; ids between the frontier
//! and the first of them are declared vacant so the peer does not wait on them.

use intersession_layer_messaging::testing::{
    test_queues, InMemoryBackend, InMemoryNetwork, TestMessage,
};
use intersession_layer_messaging::{Backend, IlmOptions, MessageMetadata, ILM};
use std::collections::HashMap;
use std::time::Duration;

const ALICE: usize = 1;
const BOB: usize = 2;
/// Where Bob's delivery frontier for Alice already stands.
const FRONTIER: usize = 50;

type Inbox = citadel_io::tokio::sync::mpsc::UnboundedReceiver<TestMessage>;

async fn seed(backend: &InMemoryBackend<TestMessage>, key: &str, value: usize, peer: usize) {
    let map: HashMap<usize, usize> = HashMap::from([(peer, value)]);
    let bytes = bincode2::serialize(&map).expect("encode");
    backend.store_value(key, &bytes).await.expect("seed");
}

async fn drain(inbox: &mut Inbox, within: Duration) -> Vec<u8> {
    let mut got = Vec::new();
    while let Ok(Some(m)) = citadel_io::tokio::time::timeout(within, inbox.recv()).await {
        got.extend_from_slice(m.contents());
    }
    got
}

/// Alice's store holds `queued` for Bob, unsent, and mints from `next_id`;
/// Bob's frontier for Alice is `FRONTIER`. What Bob's application receives.
async fn bob_receives(queued: &[usize], next_id: Option<usize>) -> (Vec<u8>, bool) {
    let alice_store = InMemoryBackend::<TestMessage>::new();
    for (n, id) in queued.iter().enumerate() {
        let message = TestMessage::construct_from_parts(ALICE, BOB, *id, vec![10 + n as u8]);
        alice_store.store_outbound(message).await.expect("queue");
    }
    if let Some(next) = next_id {
        seed(&alice_store, "next_unique_id", next, BOB).await;
    }
    let bob_store = InMemoryBackend::<TestMessage>::new();
    seed(&bob_store, "last_delivered", FRONTIER, ALICE).await;
    seed(&bob_store, "last_received_from", FRONTIER, ALICE).await;

    let network = InMemoryNetwork::<TestMessage>::new();
    let (to_bob, mut bob_app) = citadel_io::tokio::sync::mpsc::unbounded_channel();
    let _bob = ILM::new(
        bob_store,
        to_bob,
        network.add_peer(BOB).await,
        IlmOptions::LEGACY,
        test_queues(),
    )
    .await
    .expect("bob");
    let (sink, _) = citadel_io::tokio::sync::mpsc::unbounded_channel();
    let _alice = ILM::new(
        alice_store.clone(),
        sink,
        network.add_peer(ALICE).await,
        IlmOptions::LEGACY,
        test_queues(),
    )
    .await
    .expect("alice");

    let got = drain(&mut bob_app, Duration::from_secs(4)).await;
    let emptied = alice_store
        .get_pending_outbound()
        .await
        .expect("read")
        .is_empty();
    (got, emptied)
}

#[citadel_io::tokio::test]
async fn unsent_messages_below_the_frontier_are_renumbered_and_delivered_in_order() {
    let (got, emptied) = bob_receives(&[0, 1, 2], None).await;
    assert_eq!(
        got,
        vec![10, 11, 12],
        "messages below a frontier this node did not number were lost"
    );
    assert!(emptied, "delivered messages are still queued");
}

#[citadel_io::tokio::test]
async fn ids_skipped_by_the_renumbering_are_declared_vacant() {
    // Alice already minted past the frontier, so the first new id leaves a gap.
    let (got, emptied) = bob_receives(&[3, 4, 5], Some(70)).await;
    assert_eq!(
        got,
        vec![10, 11, 12],
        "Bob waited on ids nobody will ever send"
    );
    assert!(emptied, "delivered messages are still queued");
}
