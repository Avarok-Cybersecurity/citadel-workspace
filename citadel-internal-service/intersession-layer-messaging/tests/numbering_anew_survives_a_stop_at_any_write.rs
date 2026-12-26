//! Queued messages are given new ids when a store turns out to be behind, or a peer's frontier is
//! past them. Stopped at any write of that, and stopped again in the next start, they still
//! arrive: each once, and in the order they were said.

mod support;

use futures::future::join_all;
use intersession_layer_messaging::testing::InMemoryNetwork;
use intersession_layer_messaging::{Backend, MessageMetadata};
use std::collections::HashMap;
use support::numbered::{copied, retired, Node, Said, Store};
use support::stops::{ended, stopped_after};

const ALICE: u64 = 1;
const BOB: u64 = 2;
const CAROL: u64 = 3;
/// More writes than either case makes; `stopped_everywhere` checks that it is. A takeover makes
/// 35, a frontier past the queue 46: at 40 the check held only while the cases, all on one thread,
/// were too slow to reach their last writes before they were let go.
const WRITES: usize = 50;

/// Bob was told a1, and three more were queued when the other agent died.
async fn a_takeover(stops: &[usize]) -> bool {
    let network = InMemoryNetwork::new();
    let (first, bobs, carols) = (Store::new(), Store::new(), Store::new());
    let mut bob = Node::start(&network, BOB, &bobs).await;
    let alice = Node::start(&network, ALICE, &first).await;
    alice.says(BOB, b"a1").await;
    bob.hears(b"a1").await;
    retired(&first).await;
    drop(bob);
    network.disconnect_peer(BOB).await;
    for what in [b"a2", b"a3", b"a4"] {
        alice.says(BOB, what).await;
    }
    for what in [b"c1", b"c2"] {
        alice.says(CAROL, what).await;
    }
    let second = copied(&first).await;
    drop(alice);
    ended().await;

    let mut reached = true;
    for writes in stops {
        reached &= stopped_after(&network, &second, ALICE, *writes).await;
    }
    let mut bob = Node::start(&network, BOB, &bobs).await;
    let mut carol = Node::start(&network, CAROL, &carols).await;
    let alice = Node::start(&network, ALICE, &second).await;
    alice.says(BOB, b"a5").await;
    for what in [b"a2", b"a3", b"a4", b"a5"] {
        bob.hears(what).await;
    }
    for what in [b"c1", b"c2"] {
        carol.hears(what).await;
    }
    bob.hears_nothing_more().await;
    reached
}

/// Bob's frontier, as he told it, is past three messages that were never sent.
async fn a_frontier_past_them(stops: &[usize]) -> bool {
    const FRONTIER: u64 = 5_000_000_000_000_000;
    let at = |peer: u64| bincode2::serialize(&HashMap::from([(peer, FRONTIER)])).expect("encode");
    let network = InMemoryNetwork::new();
    let (alices, bobs) = (Store::new(), Store::new());
    for (id, what) in [(1, b"a2"), (2, b"a3"), (3, b"a4")] {
        let said = Said::construct_from_parts(ALICE, BOB, id, what.to_vec());
        alices.store_outbound(said).await.expect("queued");
    }
    for key in ["last_delivered", "last_received_from"] {
        bobs.store_value(key, &at(ALICE)).await.expect("seed");
    }
    let nothing = bincode2::serialize(&HashMap::<u64, u64>::new()).expect("encode");
    for (key, value) in [("last_acked", at(BOB)), ("sent_through", nothing)] {
        alices.store_value(key, &value).await.expect("seed");
    }
    let mut bob = Node::start(&network, BOB, &bobs).await;
    let mut reached = true;
    for writes in stops {
        reached &= stopped_after(&network, &alices, ALICE, *writes).await;
    }
    let alice = Node::start(&network, ALICE, &alices).await;
    alice.says(BOB, b"a5").await;
    for what in [b"a2", b"a3", b"a4", b"a5"] {
        bob.hears(what).await;
    }
    bob.hears_nothing_more().await;
    reached
}

/// Runs `case` stopped once at every write, and again at each of some writes of the next start.
async fn stopped_everywhere<F, R>(case: F)
where
    F: Fn(Vec<usize>) -> R,
    R: std::future::Future<Output = bool>,
{
    let once = join_all((1..WRITES).map(|first| case(vec![first]))).await;
    let reached = once.iter().filter(|reached| **reached).count();
    assert!(
        (5..WRITES - 1).contains(&reached),
        "{reached} writes were stopped at"
    );
    let again = [1, 2, 3, 5, 8, 11];
    let twice = (1..=reached).flat_map(|first| again.map(|second| vec![first, second]));
    let _reached = join_all(twice.map(case)).await;
}

#[citadel_io::tokio::test]
async fn taking_over_from_a_copy() {
    stopped_everywhere(|stops| async move { a_takeover(&stops).await }).await;
}

#[citadel_io::tokio::test]
async fn a_frontier_past_what_is_queued() {
    stopped_everywhere(|stops| async move { a_frontier_past_them(&stops).await }).await;
}
