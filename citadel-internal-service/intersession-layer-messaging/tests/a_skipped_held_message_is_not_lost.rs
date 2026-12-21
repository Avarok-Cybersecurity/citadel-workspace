//! A message held behind a gap, then stepped over by the account's other agent, still arrives.
//!
//! Two agents hold one account, each on its own store (a_store_that_is_behind_loses_nothing.rs).
//! The first loses one message on the wire and the one after it arrives, held behind the gap; then
//! it stops. The second goes on from an older copy, numbers anew from the clock and tells the peer
//! that every id beneath its own is vacant, so the peer drops what it held and moves past. Both of
//! the first agent's messages are still queued in its own store, and it comes back.
//!
//! It comes back, in the second case, without hearing where Bob's frontier stands: its Poll says
//! what it delivered from Bob, which Bob does not answer, and Bob saw no peer come or go. So it
//! sends its two messages again under their old ids, at or below that frontier, and Bob took each
//! for one he had delivered and acknowledged it by its id -- which the agent, having sent that id,
//! read as a delivery and cleared. Both were shown sent and never heard.

mod support;

use intersession_layer_messaging::testing::InMemoryNetwork;
use intersession_layer_messaging::Backend;
use std::time::Duration;
use support::lossy::Lossy;
use support::numbered::{copied, retired, Node, Said, Store};

const ALICE: u64 = 1;
const BOB: u64 = 2;

async fn holding(store: &Store, what: &[u8]) -> bool {
    let waiting = store.get_pending_inbound().await.expect("read");
    waiting.iter().any(|m: &Said| m.what == what)
}

async fn comes_to_hold(store: &Store, what: &[u8]) {
    for _ in 0..100 {
        if holding(store, what).await {
            return;
        }
        citadel_io::tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("{what:?} was never held");
}

/// The first agent loses `a1` and Bob holds `a2` behind it; the second agent, from a copy made
/// before either, says `y1`. Returns Bob and the first agent's store.
async fn held_then_stepped_over(network: &InMemoryNetwork<Said>, bob_spoke: bool) -> (Node, Store) {
    let (first, bobs) = (Store::new(), Store::new());
    let mut bob = Node::start(network, BOB, &bobs).await;
    let wire = Lossy::join(network, ALICE).await;
    let mut x = Node::over(wire.clone(), &first).await;
    x.says(BOB, b"a0").await;
    bob.hears(b"a0").await;
    if bob_spoke {
        bob.says(ALICE, b"b0").await;
        x.hears(b"b0").await;
        retired(&bobs).await;
    }
    retired(&first).await;
    let second = copied(&first).await;

    wire.loses(b"a1");
    x.says(BOB, b"a1").await;
    x.says(BOB, b"a2").await;
    comes_to_hold(&bobs, b"a2").await;
    drop(x);

    let y = Node::start(network, ALICE, &second).await;
    y.says(BOB, b"y1").await;
    bob.hears(b"y1").await;
    retired(&second).await;
    assert!(
        !holding(&bobs, b"a2").await,
        "precondition: the vacancy notice dropped the held message"
    );
    drop(y);
    (bob, first)
}

async fn the_first_agent_comes_back(bob_spoke: bool) {
    let network = InMemoryNetwork::new();
    let (mut bob, first) = held_then_stepped_over(&network, bob_spoke).await;
    let _x = Node::start(&network, ALICE, &first).await;
    bob.hears(b"a1").await;
    bob.hears(b"a2").await;
    bob.hears_nothing_more().await;
    retired(&first).await;
}

/// Its Poll says it delivered nothing from Bob, so Bob answers with his frontier first.
#[citadel_io::tokio::test]
async fn told_the_frontier_it_delivers_both() {
    the_first_agent_comes_back(false).await;
}

/// Nobody tells it the frontier: what it sends again is what tells it.
#[citadel_io::tokio::test]
async fn untold_it_still_delivers_both() {
    the_first_agent_comes_back(true).await;
}

/// The other side of it: one Bob delivered, whose ACK was lost before the second agent stepped
/// over it, is acknowledged by its id when it comes again, and not delivered twice.
#[citadel_io::tokio::test]
async fn what_was_delivered_is_not_delivered_again() {
    let network = InMemoryNetwork::new();
    let (first, bobs) = (Store::new(), Store::new());
    let bobs_wire = Lossy::join(&network, BOB).await;
    let mut bob = Node::over(bobs_wire.clone(), &bobs).await;
    let mut x = Node::start(&network, ALICE, &first).await;
    x.says(BOB, b"a0").await;
    bob.hears(b"a0").await;
    bob.says(ALICE, b"b0").await;
    x.hears(b"b0").await;
    retired(&first).await;
    retired(&bobs).await;
    let second = copied(&first).await;

    bobs_wire.loses_acks(true);
    x.says(BOB, b"a1").await;
    bob.hears(b"a1").await;
    drop(x);
    bobs_wire.loses_acks(false);

    let y = Node::start(&network, ALICE, &second).await;
    y.says(BOB, b"y1").await;
    bob.hears(b"y1").await;
    retired(&second).await;
    drop(y);

    let _x = Node::start(&network, ALICE, &first).await;
    retired(&first).await;
    bob.hears_nothing_more().await;
}
