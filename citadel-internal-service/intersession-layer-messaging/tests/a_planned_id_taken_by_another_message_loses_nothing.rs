//! A move of queued rows is stored as a plan before its first row moves (renumber.rs). Where the
//! agent stops in between and the account's record is taken by the other agent of this computer,
//! a message that agent queued is put back beside the record, and may land on an id the plan
//! gave one of the rows. Neither message is lost, and the rows keep their order.

mod support;

use intersession_layer_messaging::testing::InMemoryNetwork;
use intersession_layer_messaging::{Backend, MessageMetadata};
use std::collections::HashMap;
use std::time::Duration;
use support::numbered::{Node, Said, Store};
use support::stops::stopped_after;

const ALICE: u64 = 1;
const BOB: u64 = 2;
const FRONTIER: u64 = 5_000_000_000_000_000;
/// More writes than the move makes.
const WRITES: usize = 30;
const OTHER: &[u8] = b"x1";

/// The stored plan, as `move_plan::Move` is written: each row's old and new id, and the vacancy.
type Plans = HashMap<u64, (Vec<(u64, u64)>, u64)>;

/// Puts `OTHER` on the first id the plan gives a row that has not moved yet. Whether it could.
async fn put_back_on_a_planned_id(store: &Store) -> bool {
    let Some(bytes) = store.load_value("moving").await.expect("read") else {
        return false;
    };
    let plans: Plans = bincode2::deserialize(&bytes).expect("a plan");
    let queued: Vec<u64> = store
        .get_pending_outbound()
        .await
        .expect("read")
        .iter()
        .map(|m| m.message_id())
        .collect();
    let Some((ids, _vacant)) = plans.get(&BOB) else {
        return false;
    };
    let free = ids
        .iter()
        .find(|(old, new)| queued.contains(old) && !queued.contains(new));
    let Some((_, new)) = free else {
        return false;
    };
    let other = Said::construct_from_parts(ALICE, BOB, *new, OTHER.to_vec());
    store.store_outbound(other).await.expect("put back");
    true
}

/// Bob hears everything once: `OTHER` anywhere, the rest in the order they were said.
async fn hears_all_once(bob: &mut Node, said: &[&[u8]]) {
    let mut heard = Vec::new();
    while heard.len() < said.len() + 1 {
        let next = citadel_io::tokio::time::timeout(Duration::from_secs(8), bob.inbox.recv());
        let next = next
            .await
            .unwrap_or_else(|_| panic!("heard only {heard:?}"));
        heard.push(next.expect("open").what);
    }
    bob.hears_nothing_more().await;
    let in_order: Vec<&[u8]> = heard
        .iter()
        .map(Vec::as_slice)
        .filter(|w| *w != OTHER)
        .collect();
    assert_eq!(in_order, said, "heard {heard:?}");
}

async fn a_case(writes: usize) -> bool {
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
    let _reached = stopped_after(&network, &alices, ALICE, writes).await;
    if !put_back_on_a_planned_id(&alices).await {
        return false;
    }
    let alice = Node::start(&network, ALICE, &alices).await;
    alice.says(BOB, b"a5").await;
    hears_all_once(&mut bob, &[b"a2", b"a3", b"a4", b"a5"]).await;
    true
}

#[citadel_io::tokio::test]
async fn neither_message_is_lost() {
    let cases = futures::future::join_all((1..WRITES).map(a_case)).await;
    let put = cases.iter().filter(|put| **put).count();
    assert!(put > 0, "no stop left a plan with a row still to move");
}
