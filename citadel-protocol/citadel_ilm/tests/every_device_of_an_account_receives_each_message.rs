//! A message sent to an account reaches every device of it, once each and in order, whenever
//! each device is there to take it; and the sender's own other devices get a copy.
//!
//! Delivery used to target one device stream. A message reached whichever device it was numbered
//! for; the account's other devices never had it. Now each message is queued once per device in
//! the account's roster, each copy in that device's own stream (delivery.rs, fanout.rs).

mod support;

use intersession_layer_messaging::testing::{Address, InMemoryBackend};
use std::time::Duration;
use support::accounts::{delivered, delivered_n, empties, queued, receive, World, QUIET_AFTER};

const ALICE: Address = Address { cid: 1, device: 0 };
const ALICE_LAPTOP: Address = Address { cid: 1, device: 1 };
const BOB: u64 = 2;
const PHONE: Address = Address {
    cid: BOB,
    device: 0,
};
const LAPTOP: Address = Address {
    cid: BOB,
    device: 1,
};
const TABLET: Address = Address {
    cid: BOB,
    device: 2,
};
const PATIENCE: Duration = Duration::from_secs(8);

#[citadel_io::tokio::test]
async fn three_devices_one_away_for_a_day_and_a_restart_each_receive_once_in_order() {
    let (world, mut reports) = World::new(&[ALICE, PHONE, LAPTOP, TABLET]);
    let store = InMemoryBackend::new();
    let (alice, _) = world.node(ALICE, &store).await;
    let (_phone, mut phone) = world.node(PHONE, &InMemoryBackend::new()).await;
    let (_laptop, mut laptop) = world.node(LAPTOP, &InMemoryBackend::new()).await;
    for byte in [10u8, 11, 12] {
        alice
            .send_to_account(BOB, vec![byte], None)
            .await
            .expect("accepted");
    }
    assert_eq!(
        receive(&mut phone, 3, PATIENCE).await,
        [10, 11, 12],
        "the phone"
    );
    assert_eq!(
        receive(&mut laptop, 3, PATIENCE).await,
        [10, 11, 12],
        "the laptop"
    );
    let ticks = delivered_n(&mut reports, 3, PATIENCE).await;
    assert_eq!(
        ticks,
        [(BOB, 10), (BOB, 11), (BOB, 12)],
        "not one delivery per message"
    );
    assert_eq!(
        queued(&store).await,
        3,
        "the tablet's copies were not kept for it"
    );

    // The sender restarts while the tablet is still away, its link going with it.
    world.network.disconnect_peer(ALICE).await;
    drop(alice);
    let (_alice, _) = world.node(ALICE, &store).await;
    let (_tablet, mut tablet) = world.node(TABLET, &InMemoryBackend::new()).await;
    assert_eq!(
        receive(&mut tablet, 3, PATIENCE).await,
        [10, 11, 12],
        "the tablet, back"
    );
    assert!(
        empties(&store, PATIENCE).await,
        "settled messages are still queued"
    );
    assert!(
        delivered(&mut reports).is_empty(),
        "a delivery was reported twice"
    );
    assert!(
        receive(&mut phone, 0, QUIET_AFTER).await.is_empty(),
        "the phone, again"
    );
}

#[citadel_io::tokio::test]
async fn a_device_added_mid_conversation_receives_what_is_still_pending() {
    let (world, mut reports) = World::new(&[ALICE, PHONE]);
    let store = InMemoryBackend::new();
    let (alice, _) = world.node(ALICE, &store).await;
    let (_phone, mut phone) = world.node(PHONE, &InMemoryBackend::new()).await;
    alice
        .send_to_account(BOB, vec![10], None)
        .await
        .expect("accepted");
    assert_eq!(receive(&mut phone, 1, PATIENCE).await, [10]);
    assert!(
        empties(&store, PATIENCE).await,
        "precondition: the first message settled"
    );

    world.network.disconnect_peer(PHONE).await;
    alice
        .send_to_account(BOB, vec![11], None)
        .await
        .expect("accepted");
    world.roster.add(LAPTOP);
    let (_laptop, mut laptop) = world.node(LAPTOP, &InMemoryBackend::new()).await;
    assert_eq!(
        receive(&mut laptop, 1, PATIENCE).await,
        [11],
        "not exactly what was pending"
    );
    assert_eq!(
        delivered_n(&mut reports, 2, PATIENCE).await,
        [(BOB, 10), (BOB, 11)]
    );
}

#[citadel_io::tokio::test]
async fn a_device_removed_from_the_roster_never_fails_the_message() {
    let (world, mut reports) = World::new(&[ALICE, PHONE, LAPTOP]);
    let store = InMemoryBackend::new();
    let (alice, _) = world.node(ALICE, &store).await;
    let (_phone, mut phone) = world.node(PHONE, &InMemoryBackend::new()).await;
    alice
        .send_to_account(BOB, vec![10], None)
        .await
        .expect("accepted");
    assert_eq!(receive(&mut phone, 1, PATIENCE).await, [10]);
    assert_eq!(delivered_n(&mut reports, 1, PATIENCE).await, [(BOB, 10)]);
    assert_eq!(
        queued(&store).await,
        1,
        "precondition: the laptop's copy waits"
    );

    world.roster.remove(LAPTOP);
    assert!(
        empties(&store, PATIENCE).await,
        "the removed device's copy is still queued"
    );
    assert!(delivered(&mut reports).is_empty(), "reported again");
}

#[citadel_io::tokio::test]
async fn the_senders_other_device_gets_a_copy_that_never_counts_as_delivered() {
    let (world, mut reports) = World::new(&[ALICE, ALICE_LAPTOP, PHONE]);
    let store = InMemoryBackend::new();
    let (alice, _) = world.node(ALICE, &store).await;
    let (_own, mut own) = world.node(ALICE_LAPTOP, &InMemoryBackend::new()).await;
    alice
        .send_to_account(BOB, vec![10], None)
        .await
        .expect("accepted");
    assert_eq!(
        receive(&mut own, 1, PATIENCE).await,
        [10],
        "no copy on the sender's laptop"
    );
    assert!(
        delivered_n(&mut reports, 1, QUIET_AFTER).await.is_empty(),
        "the sender's own copy counted as delivered"
    );

    let (_phone, mut phone) = world.node(PHONE, &InMemoryBackend::new()).await;
    assert_eq!(receive(&mut phone, 1, PATIENCE).await, [10]);
    assert_eq!(delivered_n(&mut reports, 1, PATIENCE).await, [(BOB, 10)]);
    assert!(empties(&store, PATIENCE).await);
}
