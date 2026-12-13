//! One device of an account whose stream is at its cap never blocks the account's other devices.
//! It falls behind: its stream keeps what it holds, in order, with no copy added behind the cap;
//! what it misses is owed to it (the newest `cap`, the rest counted lost); and once it comes back
//! and empties its stream, what it is owed follows, oldest first, once each. A send is refused
//! only when no device of the account took it.
//!
//! Before, `send_to_account` refused the whole message when any one copy was refused, so a single
//! laptop left shut for a week stopped every message to its owner ("Not sent: too many
//! undelivered messages").
//!
//! Controls (each run): refuse on any refused copy (`refused` without `!reached`) → four cases
//! fail; never refuse (`!reached` → `false`) → the refusal case; skip `catch_up` in
//! `reconcile_devices` → the returning, overflow and restart cases; let a behind device take new
//! copies (drop the `is_behind` branch) → the overtaking case; skip `owe_what_is_lacking` on load
//! → the restart case.

mod support;

use intersession_layer_messaging::testing::{Address, InMemoryBackend};
use intersession_layer_messaging::Backend;
use intersession_layer_messaging::{NetworkError, QueueLimitKind, QueueLimits};
use std::time::Duration;
use support::accounts::{empties, receive, World};

const ALICE: Address = Address { cid: 1, device: 0 };
const BOB: u64 = 2;
const PHONE: Address = Address {
    cid: BOB,
    device: 0,
};
const LAPTOP: Address = Address {
    cid: BOB,
    device: 1,
};
const PATIENCE: Duration = Duration::from_secs(8);
const CAP: usize = 3;

/// Sends one message to Bob and waits for the phone to take it and its stream to empty, so the
/// phone never reaches the cap itself.
async fn one_to_the_phone(
    alice: &support::accounts::Node,
    store: &InMemoryBackend<intersession_layer_messaging::testing::DeviceMessage>,
    phone: &mut support::accounts::Inbox,
    byte: u8,
) {
    alice
        .send_to_account(BOB, vec![byte], None)
        .await
        .unwrap_or_else(|e| panic!("message {byte} refused: {e:?}"));
    assert_eq!(receive(phone, 1, PATIENCE).await, [byte]);
    let emptied = support::eventually(PATIENCE, || async {
        let pending = store.get_pending_outbound().await.expect("read");
        !pending.iter().any(|m| m.destination == PHONE)
    })
    .await;
    assert!(emptied, "the phone's copy of {byte} was never acknowledged");
}

fn limits() -> QueueLimits {
    QueueLimits::new(CAP, 64, Duration::from_secs(3600)).expect("limits")
}

#[citadel_io::tokio::test]
async fn a_full_laptop_does_not_stop_the_phone() {
    let (world, _reports) = World::new(&[ALICE, PHONE, LAPTOP]);
    let store = InMemoryBackend::new();
    let (alice, _) = world.node_limited(ALICE, &store, limits()).await;
    let (_phone, mut phone) = world.node(PHONE, &InMemoryBackend::new()).await;
    for byte in 10u8..16 {
        one_to_the_phone(&alice, &store, &mut phone, byte).await;
    }
}

#[citadel_io::tokio::test]
async fn a_send_no_device_of_the_account_can_take_is_refused() {
    let (world, _reports) = World::new(&[ALICE, PHONE, LAPTOP]);
    let (alice, _) = world
        .node_limited(ALICE, &InMemoryBackend::new(), limits())
        .await;
    for byte in 10u8..13 {
        alice
            .send_to_account(BOB, vec![byte], None)
            .await
            .expect("room");
    }
    let refused = alice.send_to_account(BOB, vec![13], None).await;
    assert!(
        matches!(
            refused,
            Err(NetworkError::QueueFull {
                limit: QueueLimitKind::PerPeer,
                ..
            })
        ),
        "{refused:?}"
    );
    // Still refused once both are behind: nothing was sent, so nothing is owed.
    let again = alice.send_to_account(BOB, vec![14], None).await;
    assert!(
        matches!(again, Err(NetworkError::QueueFull { .. })),
        "{again:?}"
    );
}

#[citadel_io::tokio::test]
async fn a_returning_laptop_gets_its_stream_then_what_it_is_owed_once_each_in_order() {
    let (world, _reports) = World::new(&[ALICE, PHONE, LAPTOP]);
    let store = InMemoryBackend::new();
    let (alice, _) = world.node_limited(ALICE, &store, limits()).await;
    let (_phone, mut phone) = world.node(PHONE, &InMemoryBackend::new()).await;
    for byte in 10u8..15 {
        one_to_the_phone(&alice, &store, &mut phone, byte).await;
    }

    let (_laptop, mut laptop) = world.node(LAPTOP, &InMemoryBackend::new()).await;
    assert_eq!(
        receive(&mut laptop, 5, PATIENCE).await,
        [10, 11, 12, 13, 14],
        "the laptop: its stream, then what it missed"
    );
    alice
        .send_to_account(BOB, vec![15], None)
        .await
        .expect("accepted");
    assert_eq!(
        receive(&mut laptop, 1, PATIENCE).await,
        [15],
        "caught up, it takes new ones"
    );
    assert_eq!(receive(&mut phone, 1, PATIENCE).await, [15]);
    assert!(
        empties(&store, PATIENCE).await,
        "a repaid copy is still queued"
    );
}

#[citadel_io::tokio::test]
async fn more_missed_than_the_cap_keeps_the_newest_and_never_reorders() {
    let (world, _reports) = World::new(&[ALICE, PHONE, LAPTOP]);
    let store = InMemoryBackend::new();
    let (alice, _) = world.node_limited(ALICE, &store, limits()).await;
    let (_phone, mut phone) = world.node(PHONE, &InMemoryBackend::new()).await;
    for byte in 10u8..18 {
        one_to_the_phone(&alice, &store, &mut phone, byte).await;
    }
    let (_laptop, mut laptop) = world.node(LAPTOP, &InMemoryBackend::new()).await;
    // Its stream (10-12), then the newest three it missed (15-17); 13 and 14 were not kept.
    assert_eq!(
        receive(&mut laptop, 6, PATIENCE).await,
        [10, 11, 12, 15, 16, 17]
    );
    assert!(empties(&store, PATIENCE).await);
}

/// Which devices are behind is held in memory; a restart finds the laptop behind again, owes it
/// what it lacks in the order sent, and loses nothing it was owed.
#[citadel_io::tokio::test]
async fn a_restart_while_the_laptop_is_behind_still_owes_it_everything_in_order() {
    let (world, _reports) = World::new(&[ALICE, PHONE, LAPTOP]);
    let store = InMemoryBackend::new();
    let (alice, _) = world.node_limited(ALICE, &store, limits()).await;
    let (_phone, mut phone) = world.node(PHONE, &InMemoryBackend::new()).await;
    for byte in 10u8..14 {
        one_to_the_phone(&alice, &store, &mut phone, byte).await;
    }
    world.network.disconnect_peer(ALICE).await;
    drop(alice);
    let (alice, _) = world.node_limited(ALICE, &store, limits()).await;
    for byte in 14u8..16 {
        one_to_the_phone(&alice, &store, &mut phone, byte).await;
    }
    let (_laptop, mut laptop) = world.node(LAPTOP, &InMemoryBackend::new()).await;
    assert_eq!(
        receive(&mut laptop, 6, PATIENCE).await,
        [10, 11, 12, 13, 14, 15]
    );
    assert!(empties(&store, PATIENCE).await);
}

/// A behind laptop whose stream drops below the cap is still behind until it has emptied: a new
/// message is owed after what it already missed, never queued ahead of it.
#[citadel_io::tokio::test]
async fn room_in_a_behind_stream_never_lets_a_new_message_overtake_a_missed_one() {
    let (world, _reports) = World::new(&[ALICE, PHONE, LAPTOP]);
    let store = InMemoryBackend::new();
    let (alice, _) = world.node_limited(ALICE, &store, limits()).await;
    let (_phone, mut phone) = world.node(PHONE, &InMemoryBackend::new()).await;
    for byte in 10u8..14 {
        one_to_the_phone(&alice, &store, &mut phone, byte).await;
    }
    // The laptop's copy of 10 (the first id in its stream) goes, as if acknowledged.
    store
        .clear_message_outbound(LAPTOP, 0)
        .await
        .expect("cleared");
    one_to_the_phone(&alice, &store, &mut phone, 14).await;
    let (_laptop, mut laptop) = world.node(LAPTOP, &InMemoryBackend::new()).await;
    assert_eq!(receive(&mut laptop, 4, PATIENCE).await, [11, 12, 13, 14]);
}
