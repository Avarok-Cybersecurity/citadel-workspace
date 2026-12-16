//! Evicting receipts at the map's ceiling never releases a held message.
//!
//! `received_messages` maps (peer, id) -> receipt time. Under gap patience
//! that time WAS the clock that let a held message be delivered out of order,
//! and eviction had to be careful not to reset it. There is no such clock now:
//! a held message waits for its gap however old its receipt and whether or not
//! the receipt survives eviction. Eviction still prefers delivered entries,
//! because a held message's receipt is what keeps its retransmissions from
//! being stored again.

use intersession_layer_messaging::testing::test_queues;
use intersession_layer_messaging::testing::{InMemoryBackend, InMemoryNetwork, TestMessage};
use intersession_layer_messaging::IlmOptions;
use intersession_layer_messaging::{Backend, MessageMetadata, ILM};
use std::time::Duration;

const LOCAL: usize = 0;
const PEER: usize = 1;

/// `MAX_MAP_SIZE` in the crate, kept as a literal so a change there makes
/// this test be re-read rather than silently follow.
const MAP_CEILING: usize = 1000;

const DELIVERED_THROUGH: usize = MAP_CEILING + 4;
/// Held behind a gap: DELIVERED_THROUGH + 1 never arrives.
const HELD_ID: usize = DELIVERED_THROUGH + 2;
const HELD_RECEIVED_AT: u64 = 1;

#[citadel_io::tokio::test]
async fn an_ancient_held_message_survives_eviction_and_stays_held() {
    let backend = InMemoryBackend::<TestMessage>::new();
    backend
        .store_inbound(TestMessage::construct_from_parts(
            PEER,
            LOCAL,
            HELD_ID,
            b"held".to_vec(),
        ))
        .await
        .expect("store held");

    let (tx, mut rx) = citadel_io::tokio::sync::mpsc::unbounded_channel::<TestMessage>();
    let network = InMemoryNetwork::<TestMessage>::new().add_peer(LOCAL).await;
    let ilm = ILM::new(
        backend.clone(),
        tx,
        network,
        IlmOptions::LEGACY,
        test_queues(),
    )
    .await
    .expect("ILM");
    let tracker = ilm.tracker_for_tests();

    // Everything up to DELIVERED_THROUGH is delivered; the held message has
    // the oldest receipt of all, so "evict the oldest" would pick it.
    tracker.last_delivered.insert(PEER, DELIVERED_THROUGH);
    tracker
        .received_messages
        .insert((PEER, HELD_ID), HELD_RECEIVED_AT);
    for id in 1..=DELIVERED_THROUGH {
        tracker
            .received_messages
            .insert((PEER, id), 1_000 + id as u64);
    }
    assert!(tracker.received_messages.len() > MAP_CEILING);

    tracker.drop_lru_if_full();

    assert!(
        tracker.received_messages.len() <= MAP_CEILING,
        "the eviction did not bring the map back under its ceiling"
    );
    assert!(
        tracker.received_messages.contains_key(&(PEER, HELD_ID)),
        "the held message's receipt was evicted while delivered ones remained"
    );

    let released = citadel_io::tokio::time::timeout(Duration::from_secs(3), rx.recv()).await;
    assert!(
        released.is_err(),
        "a message held behind a gap was delivered: {released:?}"
    );
    assert_eq!(
        backend.get_pending_inbound().await.expect("pending").len(),
        1,
        "the held message must still be queued, waiting for its gap"
    );
    drop(ilm);
}
