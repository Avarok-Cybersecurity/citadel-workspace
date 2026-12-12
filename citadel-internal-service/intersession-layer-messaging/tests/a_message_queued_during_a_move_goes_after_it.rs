//! A message takes its id, and is queued a moment later. Where the rows before it are given new,
//! higher ids in that moment, it would keep the lower one and go out first.

mod support;

use async_trait::async_trait;
use citadel_io::tokio::time::{sleep, timeout};
use intersession_layer_messaging::testing::{test_queues, InMemoryNetwork};
use intersession_layer_messaging::{
    Backend, BackendError, IlmOptions, MessageMetadata, QueueKind, Queued, ILM,
};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use support::numbered::{Node, Said, Store};

const ALICE: u64 = 1;
const BOB: u64 = 2;
const FRONTIER: u64 = 5_000_000_000_000_000;
const LATE: &[u8] = b"a5";

/// `LATE` is queued once the rows before it have moved, or after a second if nothing moves. Reads
/// take a little, so that what is queued just before one is in it.
#[derive(Clone)]
struct QueuesLate {
    store: Store,
    moved: Arc<citadel_io::tokio::sync::Notify>,
    delayed: Arc<AtomicBool>,
}

type Done = Result<(), BackendError<Said>>;

#[async_trait]
impl Backend<Said> for QueuesLate {
    async fn store_outbound(&self, message: Said) -> Done {
        if message.what == LATE && !self.delayed.swap(true, Ordering::SeqCst) {
            let _moved = timeout(Duration::from_secs(1), self.moved.notified()).await;
        }
        self.store.store_outbound(message).await
    }
    async fn store_inbound(&self, message: Said) -> Done {
        self.store.store_inbound(message).await
    }
    async fn clear_message_inbound(&self, peer: u64, id: u64) -> Done {
        self.store.clear_message_inbound(peer, id).await
    }
    async fn clear_message_outbound(&self, peer: u64, id: u64) -> Done {
        self.store.clear_message_outbound(peer, id).await
    }
    async fn clear_messages_outbound(&self, peer: u64, ids: &[u64]) -> Done {
        self.store.clear_messages_outbound(peer, ids).await
    }
    async fn get_pending_outbound(&self) -> Result<Vec<Said>, BackendError<Said>> {
        sleep(Duration::from_millis(50)).await;
        self.store.get_pending_outbound().await
    }
    async fn get_pending_inbound(&self) -> Result<Vec<Said>, BackendError<Said>> {
        self.store.get_pending_inbound().await
    }
    async fn get_queued(&self, queue: QueueKind) -> Result<Vec<Queued<Said>>, BackendError<Said>> {
        self.store.get_queued(queue).await
    }
    async fn commit_inbound(&self, peer: u64, ids: &[u64], values: &[(&str, Vec<u8>)]) -> Done {
        self.store.commit_inbound(peer, ids, values).await
    }
    async fn store_value(&self, key: &str, value: &[u8]) -> Done {
        self.store.store_value(key, value).await?;
        // Told after the rows, and so as they are all under their new ids (renumber.rs).
        if key == "expired_through" {
            self.moved.notify_one();
        }
        Ok(())
    }
    async fn load_value(&self, key: &str) -> Result<Option<Vec<u8>>, BackendError<Said>> {
        self.store.load_value(key).await
    }
    async fn store_values_batched(&self, entries: &[(&str, Vec<u8>)]) -> Done {
        self.store.store_values_batched(entries).await
    }
}

#[citadel_io::tokio::test]
async fn it_goes_out_last() {
    let at = |peer: u64| bincode2::serialize(&HashMap::from([(peer, FRONTIER)])).expect("encode");
    let nothing = bincode2::serialize(&HashMap::<u64, u64>::new()).expect("encode");
    let network = InMemoryNetwork::new();
    let (alices, bobs) = (Store::new(), Store::new());
    for (id, what) in [(1, b"a2"), (2, b"a3"), (3, b"a4")] {
        let said = Said::construct_from_parts(ALICE, BOB, id, what.to_vec());
        alices.store_outbound(said).await.expect("queued");
    }
    for (key, value) in [("last_acked", at(BOB)), ("sent_through", nothing)] {
        alices.store_value(key, &value).await.expect("seed");
    }
    for key in ["last_delivered", "last_received_from"] {
        bobs.store_value(key, &at(ALICE)).await.expect("seed");
    }

    let mut bob = Node::start(&network, BOB, &bobs).await;
    let store = QueuesLate {
        store: alices,
        moved: Arc::default(),
        delayed: Arc::default(),
    };
    let (app, _inbox) = citadel_io::tokio::sync::mpsc::unbounded_channel();
    let wire = network.add_peer(ALICE).await;
    let alice = ILM::new(store, app, wire, IlmOptions::LEGACY, test_queues());
    let alice = alice.await.expect("alice");
    alice.send_to(BOB, LATE.to_vec()).await.expect("queued");
    for what in [b"a2".as_slice(), b"a3", b"a4", LATE] {
        bob.hears(what).await;
    }
}
