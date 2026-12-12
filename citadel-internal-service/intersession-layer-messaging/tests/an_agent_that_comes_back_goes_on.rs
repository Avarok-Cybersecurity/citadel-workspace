//! The installed agent was away, the browser's went on from its copy, and now the installed one
//! is back on its own older store, marked as one that may be behind. Nothing said from then on is
//! lost, either way, however long it was away and whether or not the peer noticed.

mod support;

use futures::future::join_all;
use intersession_layer_messaging::testing::InMemoryNetwork;
use intersession_layer_messaging::{Backend, STORE_IS_BEHIND};
use std::time::Duration;
use support::numbered::{copied, retired, Node, Store};

const ALICE: u64 = 1;
const BOB: u64 = 2;

async fn back_after(away: Duration, first_message_after: Duration) {
    let network = InMemoryNetwork::new();
    let (installed, bobs) = (Store::new(), Store::new());
    let mut alice = Node::start(&network, ALICE, &installed).await;
    let mut bob = Node::start(&network, BOB, &bobs).await;
    alice.says(BOB, b"a1").await;
    bob.hears(b"a1").await;
    bob.says(ALICE, b"b1").await;
    alice.hears(b"b1").await;
    retired(&installed).await;
    retired(&bobs).await;
    let browsers = copied(&installed).await;
    drop(alice);

    let mut alice = Node::start(&network, ALICE, &browsers).await;
    for (a, b) in [(b"a2", b"b2"), (b"a3", b"b3")] {
        alice.says(BOB, a).await;
        bob.hears(a).await;
        bob.says(ALICE, b).await;
        alice.hears(b).await;
    }
    retired(&browsers).await;
    retired(&bobs).await;
    drop(alice);
    if !away.is_zero() {
        network.disconnect_peer(ALICE).await;
        citadel_io::tokio::time::sleep(away).await;
    }

    let mark = installed.store_value(STORE_IS_BEHIND, &[1]);
    mark.await.expect("mark");
    let mut alice = Node::start(&network, ALICE, &installed).await;
    citadel_io::tokio::time::sleep(first_message_after).await;
    for a in [b"a4", b"a5", b"a6"] {
        alice.says(BOB, a).await;
    }
    for b in [b"b4", b"b5", b"b6"] {
        bob.says(ALICE, b).await;
    }
    for (a, b) in [(b"a4", b"b4"), (b"a5", b"b5"), (b"a6", b"b6")] {
        bob.hears(a).await;
        alice.hears(b).await;
    }
    alice.hears_nothing_more().await;
    bob.hears_nothing_more().await;
}

#[citadel_io::tokio::test]
async fn nothing_is_lost_after_a_short_or_a_long_absence() {
    let seconds = Duration::from_secs;
    let cases = [(0, 0), (1, 0), (1, 2), (12, 0), (12, 2), (30, 0)];
    let _done = join_all(cases.map(|(away, then)| back_after(seconds(away), seconds(then)))).await;
}
