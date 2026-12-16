//! An older agent could end with a number used and no message saved under it, and the peer waits
//! for that number for good. The sender finds such numbers by what it still holds and tells the
//! peer, which then shows what it was holding back: in order, each once, and nothing the sender
//! still holds is ever passed over.

use intersession_layer_messaging::testing::{
    test_queues, InMemoryBackend, InMemoryNetwork, TestMessage,
};
use intersession_layer_messaging::{
    Backend, FrameExtensions, IlmOptions, MessageMetadata, OutboundFrame, Payload,
    PeerCapabilities, UnderlyingSessionTransport, ILM,
};
use std::collections::HashMap;
use std::time::Duration;

const ALICE: usize = 1;
const BOB: usize = 2;
const CAROL: usize = 3;
/// What Bob was handed, and acknowledged, before the gap.
const DELIVERED: usize = 4;

type Store = InMemoryBackend<TestMessage>;
type Inbox = citadel_io::tokio::sync::mpsc::UnboundedReceiver<TestMessage>;
type Node = ILM<
    TestMessage,
    Store,
    citadel_io::tokio::sync::mpsc::UnboundedSender<TestMessage>,
    InMemoryNetwork<TestMessage>,
>;

fn from_alice(id: usize) -> TestMessage {
    TestMessage::construct_from_parts(ALICE, BOB, id, vec![id as u8])
}

async fn record(store: &Store, key: &str, peer: usize, id: usize) {
    let map: HashMap<usize, usize> = HashMap::from([(peer, id)]);
    let bytes = bincode2::serialize(&map).expect("encode");
    store.store_value(key, &bytes).await.expect("record");
}

/// Alice's store: Bob acknowledged `DELIVERED`; `rows` are queued, up to `sent` already sent.
async fn alices_store(rows: &[usize], sent: usize, next: usize) -> Store {
    let store = Store::new();
    for id in rows {
        store.store_outbound(from_alice(*id)).await.expect("queue");
    }
    record(&store, "last_acked", BOB, DELIVERED).await;
    record(&store, "last_sent", BOB, sent).await;
    record(&store, "sent_through", BOB, sent).await;
    record(&store, "next_unique_id", BOB, next).await;
    store
}

/// Bob's store: `held` arrived from Alice behind the gap.
async fn bobs_store(held: &[usize]) -> Store {
    let store = Store::new();
    record(&store, "last_delivered", ALICE, DELIVERED).await;
    let mut receipts: HashMap<(usize, usize), u64> = HashMap::new();
    for id in held {
        store.store_inbound(from_alice(*id)).await.expect("held");
        receipts.insert((ALICE, *id), 1);
        record(&store, "last_received_from", ALICE, *id).await;
    }
    let bytes = bincode2::serialize(&receipts).expect("encode");
    store
        .store_value("received_messages", &bytes)
        .await
        .expect("receipts");
    store
}

async fn start(network: &InMemoryNetwork<TestMessage>, id: usize, store: &Store) -> (Node, Inbox) {
    let (app, inbox) = citadel_io::tokio::sync::mpsc::unbounded_channel();
    let wire = network.add_peer(id).await;
    let ilm = ILM::new(store.clone(), app, wire, IlmOptions::LEGACY, test_queues())
        .await
        .expect("a node");
    (ilm, inbox)
}

async fn drain(inbox: &mut Inbox, quiet: Duration) -> Vec<u8> {
    let mut got = Vec::new();
    while let Ok(Some(m)) = citadel_io::tokio::time::timeout(quiet, inbox.recv()).await {
        got.extend_from_slice(m.contents());
    }
    got
}

const QUIET: Duration = Duration::from_secs(3);

#[citadel_io::tokio::test]
async fn a_stuck_chat_goes_on_by_itself() {
    // 5 was numbered and never saved; 6 and 7 were sent, and Bob holds them.
    let (hers, his) = (alices_store(&[6, 7], 7, 8).await, bobs_store(&[6, 7]).await);
    let network = InMemoryNetwork::new();
    let (_bob, mut shown) = start(&network, BOB, &his).await;
    let (alice, _) = start(&network, ALICE, &hers).await;
    assert_eq!(drain(&mut shown, QUIET).await, vec![6, 7]);

    alice.send_to(BOB, vec![8]).await.expect("queued");
    assert_eq!(drain(&mut shown, QUIET).await, vec![8]);
    let left = hers.get_pending_outbound().await.expect("read");
    assert!(left.is_empty(), "still queued: {left:?}");
}

#[citadel_io::tokio::test]
async fn what_is_saved_is_never_passed_over() {
    // 6 and 9 were never saved. 5 was sent and lost on the way; the others were not sent yet.
    let hers = alices_store(&[5, 7, 8, 10], 5, 11).await;
    let network = InMemoryNetwork::new();
    let (_bob, mut shown) = start(&network, BOB, &bobs_store(&[]).await).await;
    let (_alice, _) = start(&network, ALICE, &hers).await;
    assert_eq!(drain(&mut shown, QUIET).await, vec![5, 7, 8, 10]);
}

#[citadel_io::tokio::test]
async fn a_row_the_counter_never_caught_up_with_keeps_its_number() {
    // The agent ended after saving 5 and before saving that 5 is used.
    let hers = alices_store(&[5], DELIVERED, 5).await;
    let network = InMemoryNetwork::new();
    let (alice, _) = start(&network, ALICE, &hers).await;
    alice.send_to(BOB, vec![6]).await.expect("queued");
    let (_bob, mut shown) = start(&network, BOB, &bobs_store(&[]).await).await;
    assert_eq!(drain(&mut shown, QUIET).await, vec![5, 6]);
}

#[citadel_io::tokio::test]
async fn a_peers_notice_is_about_its_own_messages_only() {
    let his = bobs_store(&[6]).await;
    let network = InMemoryNetwork::new();
    let (_bob, mut shown) = start(&network, BOB, &his).await;
    let carol = network.add_peer(CAROL).await;
    let notice = OutboundFrame {
        payload: Payload::Poll {
            from_id: CAROL,
            to_id: BOB,
            last_received_from_peer: None,
        },
        extensions: FrameExtensions::AdvertiseAndSkip {
            capabilities: PeerCapabilities::LEGACY,
            expired_through: 1_000,
        },
    };
    carol.send_message(notice).await.expect("sent");
    assert_eq!(drain(&mut shown, QUIET).await, Vec::<u8>::new());

    // What Alice sent is all still there, and so is Bob's place in it.
    let hers = alices_store(&[5, 6], 6, 7).await;
    let (_alice, _) = start(&network, ALICE, &hers).await;
    assert_eq!(drain(&mut shown, QUIET).await, vec![5, 6]);
}
