//! An account's ILM is replaced -- a reconnect, a sign-in again -- while the old one is still
//! held or still stopping. Whatever the old one does then must not undo, block or reorder what
//! the new one does.

mod support;

use intersession_layer_messaging::testing::{
    test_queues, InMemoryBackend, InMemoryNetwork, TestMessage,
};
use intersession_layer_messaging::{Backend, IlmOptions, MessageMetadata, Numbering, Queues, ILM};
use std::collections::HashMap;
use std::time::Duration;
use support::mortal::Mortal;

const ALICE: usize = 1;
const BOB: usize = 2;
const PLENTY: usize = 100_000;

type Disk = InMemoryBackend<TestMessage>;
type Inbox = citadel_io::tokio::sync::mpsc::UnboundedReceiver<TestMessage>;

async fn record(store: &Disk, key: &str, peer: usize, id: usize) {
    let map: HashMap<usize, usize> = HashMap::from([(peer, id)]);
    let bytes = bincode2::serialize(&map).expect("encode");
    store.store_value(key, &bytes).await.expect("record");
}

async fn queue(store: &Disk, ids: &[usize]) {
    for id in ids {
        let message = TestMessage::construct_from_parts(ALICE, BOB, *id, vec![*id as u8]);
        store.store_outbound(message).await.expect("queue");
    }
}

fn shared(numbering: &Numbering) -> Queues<TestMessage> {
    Queues {
        numbering: numbering.clone(),
        ..test_queues()
    }
}

async fn node<B: Backend<TestMessage> + Send + Sync + 'static>(
    network: &InMemoryNetwork<TestMessage>,
    id: usize,
    store: B,
    queues: Queues<TestMessage>,
) -> (
    ILM<
        TestMessage,
        B,
        citadel_io::tokio::sync::mpsc::UnboundedSender<TestMessage>,
        InMemoryNetwork<TestMessage>,
    >,
    Inbox,
) {
    let (app, inbox) = citadel_io::tokio::sync::mpsc::unbounded_channel();
    let wire = network.add_peer(id).await;
    let ilm = ILM::new(store, app, wire, IlmOptions::LEGACY, queues)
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

/// The old one still runs its loops on its own link, with what it read when it started. A row
/// the new one queued past a gap must not make the old one write the vacancy record: it would
/// write every peer's entry from its stale memory over what the new one recorded.
#[citadel_io::tokio::test]
async fn the_old_instance_never_writes_the_vacancy_record() {
    let disk = Disk::new();
    record(&disk, "last_acked", BOB, 4).await;
    let (network, numbering) = (InMemoryNetwork::new(), Numbering::default());
    let bobs = Disk::new();
    record(&bobs, "last_delivered", ALICE, 4).await;
    let (_bob, _shown) = node(&network, BOB, bobs, test_queues()).await;
    let old_store = Mortal::new(&disk, PLENTY);
    let (_old, _old_inbox) = node(&network, ALICE, old_store.clone(), shared(&numbering)).await;
    let elsewhere = InMemoryNetwork::new();
    let (_new, _new_inbox) = node(&elsewhere, ALICE, disk.clone(), shared(&numbering)).await;

    queue(&disk, &[7]).await;
    citadel_io::tokio::time::sleep(Duration::from_secs(2)).await;
    assert!(
        !old_store.wrote("expired_through"),
        "the replaced instance wrote the record from its own memory"
    );
}

#[citadel_io::tokio::test]
async fn a_stop_that_never_finishes_saving_does_not_keep_the_next_from_starting() {
    let disk = Disk::new();
    let numbering = Numbering::default();
    let network = InMemoryNetwork::new();
    let old_store = Mortal::new(&disk, PLENTY);
    let (old, mut old_inbox) = node(&network, ALICE, old_store.clone(), shared(&numbering)).await;
    old_store.die();
    drop(old);
    citadel_io::tokio::time::sleep(Duration::from_millis(300)).await;
    let next = citadel_io::tokio::time::timeout(
        Duration::from_secs(3),
        node(&network, ALICE, disk.clone(), shared(&numbering)),
    )
    .await;
    assert!(
        next.is_ok(),
        "the old instance's stop holds the store's numbering"
    );
    // And the stop itself ends, its save abandoned and reported, rather than running for good.
    let ended = citadel_io::tokio::time::timeout(Duration::from_secs(15), old_inbox.recv()).await;
    assert!(matches!(ended, Ok(None)), "the stop is still saving");
}

/// Bob delivered up to 50 under a numbering Alice no longer has: her three queued rows are
/// renumbered past it, one slow save at a time, while she sends another.
#[citadel_io::tokio::test]
async fn a_send_during_a_renumbering_comes_after_every_moved_row() {
    let disk = Disk::new();
    queue(&disk, &[0, 1, 2]).await;
    let bobs = Disk::new();
    record(&bobs, "last_delivered", ALICE, 50).await;
    record(&bobs, "last_received_from", ALICE, 50).await;
    let network = InMemoryNetwork::new();
    let (_bob, mut shown) = node(&network, BOB, bobs, test_queues()).await;
    let slow = Mortal::new(&disk, PLENTY);
    *slow.saving_takes.lock().expect("delay") = Duration::from_millis(150);
    let (alice, _) = node(&network, ALICE, slow, test_queues()).await;

    let moving = || async {
        let rows = disk.get_pending_outbound().await.expect("read");
        rows.iter().any(|m| m.message_id() > 50)
    };
    assert!(support::eventually(Duration::from_secs(5), moving).await);
    alice.send_to(BOB, vec![99]).await.expect("queued");
    assert_eq!(
        drain(&mut shown, Duration::from_secs(3)).await,
        vec![0, 1, 2, 99]
    );
}
