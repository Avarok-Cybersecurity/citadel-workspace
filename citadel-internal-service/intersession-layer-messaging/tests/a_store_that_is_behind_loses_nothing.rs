//! A node taken over on a store from a little before: what the other holder of the account sent
//! and received after the last copy is in no store this one can read.
//!
//! The browser's agent does that when the installed one dies. Its peer had acknowledged ids the
//! copy never knew, so the copy's next message was taken for a duplicate -- acknowledged and
//! never shown -- and the peer's next one waited for ever behind ids it had long retired.

mod support;

use intersession_layer_messaging::testing::InMemoryNetwork;
use intersession_layer_messaging::{MessageMetadata, Payload};
use std::time::Duration;
use support::numbered::{copied, retired, Node, Said, Store};

const ALICE: u64 = 1;
const BOB: u64 = 2;
const CAROL: u64 = 3;

#[citadel_io::tokio::test]
async fn both_go_on_hearing_each_other() {
    let network = InMemoryNetwork::new();
    let (first, bobs) = (Store::new(), Store::new());
    let mut alice = Node::start(&network, ALICE, &first).await;
    let mut bob = Node::start(&network, BOB, &bobs).await;
    alice.says(BOB, b"a1").await;
    bob.hears(b"a1").await;
    bob.says(ALICE, b"b1").await;
    alice.hears(b"b1").await;
    retired(&first).await;
    retired(&bobs).await;
    let second = copied(&first).await;

    for what in [b"a2", b"a3"] {
        alice.says(BOB, what).await;
        bob.hears(what).await;
    }
    for what in [b"b2", b"b3"] {
        bob.says(ALICE, what).await;
        alice.hears(what).await;
    }
    retired(&first).await;
    retired(&bobs).await;
    drop(alice);

    let mut alice = Node::start(&network, ALICE, &second).await;
    alice.says(BOB, b"a4").await;
    bob.hears(b"a4").await;
    for what in [b"b4", b"b5", b"b6"] {
        bob.says(ALICE, what).await;
    }
    for what in [b"b4", b"b5", b"b6"] {
        alice.hears(what).await;
    }
    alice.says(BOB, b"a5").await;
    bob.hears(b"a5").await;
    alice.hears_nothing_more().await;
    bob.hears_nothing_more().await;
    drop(alice);

    // Once settled it stays so: nothing is numbered anew at the next start.
    let before = second.value("next_unique_id").await;
    let mut alice = Node::start(&network, ALICE, &second).await;
    assert_eq!(second.value("next_unique_id").await, before);
    bob.says(ALICE, b"b7").await;
    alice.hears(b"b7").await;
}

/// What was queued when the copy was made may or may not have gone out: it is not lost.
#[citadel_io::tokio::test]
async fn what_was_still_queued_goes_out() {
    let network = InMemoryNetwork::new();
    let (first, bobs) = (Store::new(), Store::new());
    let mut bob = Node::start(&network, BOB, &bobs).await;
    let alice = Node::start(&network, ALICE, &first).await;
    alice.says(BOB, b"a1").await;
    bob.hears(b"a1").await;
    retired(&first).await;
    network.disconnect_peer(BOB).await;
    alice.says(BOB, b"a2").await;
    alice.says(BOB, b"a3").await;
    let second = copied(&first).await;
    drop(alice);
    drop(bob);

    let mut bob = Node::start(&network, BOB, &bobs).await;
    let alice = Node::start(&network, ALICE, &second).await;
    alice.says(BOB, b"a4").await;
    for what in [b"a2", b"a3", b"a4"] {
        bob.hears(what).await;
    }
    bob.hears_nothing_more().await;
}

/// Someone the copy never heard of, to whom the other agent had already written.
#[citadel_io::tokio::test]
async fn someone_the_copy_never_heard_of_hears_it_too() {
    let network = InMemoryNetwork::new();
    let first = Store::new();
    let second = copied(&first).await;
    let mut carol = Node::start(&network, CAROL, &Store::new()).await;
    let alice = Node::start(&network, ALICE, &first).await;
    alice.says(CAROL, b"a1").await;
    carol.hears(b"a1").await;
    retired(&first).await;
    drop(alice);

    let mut alice = Node::start(&network, ALICE, &second).await;
    alice.says(CAROL, b"a2").await;
    carol.hears(b"a2").await;
    carol.says(ALICE, b"c1").await;
    alice.hears(b"c1").await;
}

/// Bob's frames, one by one: his `id`th message since a fixed start.
async fn arrives(network: &InMemoryNetwork<Said>, id: u64) {
    let said = Said::construct_from_parts(BOB, ALICE, 1_000 + id, vec![id as u8]);
    let frame = Payload::Message(said);
    network.send_to_peer(ALICE, frame).await.expect("sent");
    citadel_io::tokio::time::sleep(Duration::from_millis(300)).await;
}

/// One store that delivered Bob's first message and holds his third, then taken over.
async fn holding_the_third(network: &InMemoryNetwork<Said>) -> Store {
    let first = Store::new();
    let mut alice = Node::start(network, ALICE, &first).await;
    arrives(network, 1).await;
    alice.hears(&[1]).await;
    arrives(network, 3).await;
    copied(&first).await
}

/// The fifth died with a connection and the sixth did not: that the sixth is here says nothing
/// of the fifth until it comes again.
#[citadel_io::tokio::test]
async fn one_that_overtook_another_waits_for_it() {
    let network = InMemoryNetwork::new();
    let store = holding_the_third(&network).await;
    let mut alice = Node::start(&network, ALICE, &store).await;
    for id in [6, 5, 6, 5] {
        arrives(&network, id).await;
    }
    alice.hears(&[5]).await;
    alice.hears(&[6]).await;
    arrives(&network, 6).await;
    alice.hears_nothing_more().await;
}

/// The same of someone this store has only ever written to.
#[citadel_io::tokio::test]
async fn one_not_heard_from_before_is_waited_for_too() {
    let network = InMemoryNetwork::new();
    let first = Store::new();
    let alice = Node::start(&network, ALICE, &first).await;
    alice.says(BOB, b"a1").await;
    let store = copied(&first).await;
    let mut alice = Node::start(&network, ALICE, &store).await;
    for id in [6, 5, 6, 5] {
        arrives(&network, id).await;
    }
    alice.hears(&[5]).await;
    alice.hears(&[6]).await;
}

/// Settled by the first that is delivered: from then on a gap is a gap, however often what is
/// behind it comes, and after another start too.
#[citadel_io::tokio::test]
async fn a_gap_after_that_is_waited_for() {
    let network = InMemoryNetwork::new();
    let store = holding_the_third(&network).await;
    let mut alice = Node::start(&network, ALICE, &store).await;
    for id in [5, 5] {
        arrives(&network, id).await;
    }
    alice.hears(&[5]).await;
    for id in [7, 7] {
        arrives(&network, id).await;
    }
    alice.hears_nothing_more().await;
    drop(alice);
    let mut alice = Node::start(&network, ALICE, &store).await;
    for id in [7, 7, 7] {
        arrives(&network, id).await;
    }
    alice.hears_nothing_more().await;
    arrives(&network, 6).await;
    alice.hears(&[6]).await;
    alice.hears(&[7]).await;
}

/// The other never had the third either: Bob still says it, and it is taken as if new.
#[citadel_io::tokio::test]
async fn what_was_held_is_taken_when_it_comes_again() {
    let network = InMemoryNetwork::new();
    let store = holding_the_third(&network).await;
    let mut alice = Node::start(&network, ALICE, &store).await;
    for id in [2, 3] {
        arrives(&network, id).await;
    }
    alice.hears(&[2]).await;
    alice.hears(&[3]).await;
}

/// The doubt outlives a start in which that peer said nothing.
#[citadel_io::tokio::test]
async fn a_second_start_is_in_doubt_still() {
    let network = InMemoryNetwork::new();
    let store = holding_the_third(&network).await;
    drop(Node::start(&network, ALICE, &store).await);
    let mut alice = Node::start(&network, ALICE, &store).await;
    for id in [5, 5] {
        arrives(&network, id).await;
    }
    alice.hears(&[5]).await;
}
