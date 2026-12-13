//! A stream an older build filled to its cap with frames worth nothing late (typing, presence,
//! receipts, the readiness probe) lets them go when asked: a new message is accepted at once, the
//! real messages in it reach the peer in order and once each, and a peer that acknowledged some
//! numbers already neither receives them again nor waits on a number that went.
//!
//! Controls: skip the clearing in `shed_queued` → the new message is still refused; make
//! `vacate_beneath` (numbering.rs) never declare a gap → the phone waits on the first number that
//! went and receives only 1.

mod support;

use intersession_layer_messaging::testing::{Address, InMemoryBackend};
use intersession_layer_messaging::QueueLimits;
use std::time::Duration;
use support::accounts::{empties, receive, World};

const ALICE: Address = Address { cid: 1, device: 0 };
const BOB: u64 = 2;
const PHONE: Address = Address {
    cid: BOB,
    device: 0,
};
const PATIENCE: Duration = Duration::from_secs(8);
const CAP: usize = 8;
/// What the test's automatic frames carry; real messages are any other byte.
const AUTOMATIC: u8 = 0xAA;

fn limits() -> QueueLimits {
    QueueLimits::new(CAP, 64, Duration::from_secs(3600)).expect("limits")
}

fn worthless_late(contents: &[u8]) -> bool {
    contents.first() == Some(&AUTOMATIC)
}

/// Fills the phone's stream to the cap: real messages 1 and 2 among automatic frames.
async fn fill(alice: &support::accounts::Node) {
    let mut queue = vec![vec![1u8]];
    queue.extend(std::iter::repeat_n(vec![AUTOMATIC], 5));
    queue.push(vec![2u8]);
    queue.push(vec![AUTOMATIC]);
    for contents in queue {
        alice
            .send_to_account(BOB, contents, None)
            .await
            .expect("room");
    }
    assert!(
        alice.send_to_account(BOB, vec![3u8], None).await.is_err(),
        "precondition: the stream is at its cap"
    );
}

#[citadel_io::tokio::test]
async fn a_full_stream_sheds_its_automatic_frames_and_takes_a_new_message_at_once() {
    let (world, _reports) = World::new(&[ALICE, PHONE]);
    let store = InMemoryBackend::new();
    let (alice, _) = world.node_limited(ALICE, &store, limits()).await;
    fill(&alice).await;

    let shed = alice
        .shed_queued(|c| worthless_late(c))
        .await
        .expect("shed");
    assert_eq!(shed.get(&PHONE), Some(&6));
    alice
        .send_to_account(BOB, vec![3u8], None)
        .await
        .expect("accepted at once");
    assert!(alice
        .shed_queued(|c| worthless_late(c))
        .await
        .expect("again")
        .is_empty());

    let (_phone, mut phone) = world.node(PHONE, &InMemoryBackend::new()).await;
    assert_eq!(receive(&mut phone, 3, PATIENCE).await, [1, 2, 3]);
    assert!(empties(&store, PATIENCE).await);
}

#[citadel_io::tokio::test]
async fn a_peer_that_acknowledged_some_numbers_is_not_confused() {
    let (world, _reports) = World::new(&[ALICE, PHONE]);
    let store = InMemoryBackend::new();
    let (alice, _) = world.node_limited(ALICE, &store, limits()).await;
    let phone_store = InMemoryBackend::new();
    let (phone_node, mut phone) = world.node(PHONE, &phone_store).await;
    alice
        .send_to_account(BOB, vec![9u8], None)
        .await
        .expect("accepted");
    assert_eq!(receive(&mut phone, 1, PATIENCE).await, [9]);
    assert!(
        empties(&store, PATIENCE).await,
        "precondition: 9 was acknowledged"
    );
    world.network.disconnect_peer(PHONE).await;
    drop(phone_node);

    fill(&alice).await;
    alice
        .shed_queued(|c| worthless_late(c))
        .await
        .expect("shed");
    alice
        .send_to_account(BOB, vec![3u8], None)
        .await
        .expect("accepted at once");

    // The phone again, over the store it acknowledged 9 from.
    let (_phone, mut phone) = world.node(PHONE, &phone_store).await;
    assert_eq!(receive(&mut phone, 3, PATIENCE).await, [1, 2, 3]);
    assert!(empties(&store, PATIENCE).await);
}
