//! A store takes one write at a time. ILM's last save as it stops waits its turn behind a write
//! one of its own loops is in the middle of, and that loop has to go on for the turn to come. Left
//! standing, it keeps the account's store from everyone: the next ILM, the app, a sign-in.

use async_trait::async_trait;
use citadel_io::tokio::sync::{mpsc, Mutex, Notify};
use citadel_io::tokio::time::{sleep, timeout};
use intersession_layer_messaging::local_delivery::LocalDelivery;
use intersession_layer_messaging::testing::{
    test_queues, InMemoryBackend, InMemoryNetwork, TestMessage,
};
use intersession_layer_messaging::{
    Backend, BackendError, DeliveryError, IlmOptions, QueueKind, Queued, ILM,
};
use std::sync::Arc;
use std::time::Duration;

type Store = InMemoryBackend<TestMessage>;

const ALICE: usize = 1;
const BOB: usize = 2;
/// Longer than it takes a loop to see that ILM was stopped.
const A_SLOW_DISK: Duration = Duration::from_millis(600);

/// Writes one at a time, as an account's file is.
#[derive(Clone)]
struct OneAtATime {
    store: Store,
    turn: Arc<Mutex<()>>,
    /// A message is being written down.
    writing: Arc<Notify>,
}

impl OneAtATime {
    fn new() -> Self {
        Self {
            store: Store::new(),
            turn: Arc::default(),
            writing: Arc::default(),
        }
    }
}

type Done = Result<(), BackendError<TestMessage>>;

#[async_trait]
impl Backend<TestMessage> for OneAtATime {
    async fn store_outbound(&self, message: TestMessage) -> Done {
        let _turn = self.turn.lock().await;
        self.store.store_outbound(message).await
    }
    async fn store_inbound(&self, message: TestMessage) -> Done {
        let _turn = self.turn.lock().await;
        self.writing.notify_one();
        sleep(A_SLOW_DISK).await;
        self.store.store_inbound(message).await
    }
    async fn clear_message_inbound(&self, peer: usize, id: usize) -> Done {
        let _turn = self.turn.lock().await;
        self.store.clear_message_inbound(peer, id).await
    }
    async fn clear_message_outbound(&self, peer: usize, id: usize) -> Done {
        let _turn = self.turn.lock().await;
        self.store.clear_message_outbound(peer, id).await
    }
    async fn clear_messages_outbound(&self, peer: usize, ids: &[usize]) -> Done {
        let _turn = self.turn.lock().await;
        self.store.clear_messages_outbound(peer, ids).await
    }
    async fn get_pending_outbound(&self) -> Result<Vec<TestMessage>, BackendError<TestMessage>> {
        self.store.get_pending_outbound().await
    }
    async fn get_pending_inbound(&self) -> Result<Vec<TestMessage>, BackendError<TestMessage>> {
        self.store.get_pending_inbound().await
    }
    async fn get_queued(
        &self,
        queue: QueueKind,
    ) -> Result<Vec<Queued<TestMessage>>, BackendError<TestMessage>> {
        self.store.get_queued(queue).await
    }
    async fn commit_inbound(&self, peer: usize, ids: &[usize], values: &[(&str, Vec<u8>)]) -> Done {
        let _turn = self.turn.lock().await;
        self.store.commit_inbound(peer, ids, values).await
    }
    async fn store_value(&self, key: &str, value: &[u8]) -> Done {
        let _turn = self.turn.lock().await;
        self.store.store_value(key, value).await
    }
    async fn load_value(&self, key: &str) -> Result<Option<Vec<u8>>, BackendError<TestMessage>> {
        self.store.load_value(key).await
    }
    async fn store_values_batched(&self, entries: &[(&str, Vec<u8>)]) -> Done {
        let _turn = self.turn.lock().await;
        self.store.store_values_batched(entries).await
    }
}

/// Alice, who has said one thing to Bob.
async fn says_hello(
    network: &InMemoryNetwork<TestMessage>,
) -> ILM<TestMessage, Store, mpsc::UnboundedSender<TestMessage>, InMemoryNetwork<TestMessage>> {
    let (app, _inbox) = mpsc::unbounded_channel();
    let wire = network.add_peer(ALICE).await;
    let alice = ILM::new(Store::new(), app, wire, IlmOptions::LEGACY, test_queues());
    let alice = alice.await.expect("alice");
    alice.send_to(BOB, b"hello".to_vec()).await.expect("queued");
    alice
}

#[citadel_io::tokio::test]
async fn an_ilm_stopped_while_it_writes_finishes_the_write() {
    let network = InMemoryNetwork::new();
    let bobs = OneAtATime::new();
    let (app, _inbox) = mpsc::unbounded_channel();
    let wire = network.add_peer(BOB).await;
    let bob = ILM::new(bobs.clone(), app, wire, IlmOptions::LEGACY, test_queues());
    let bob = bob.await.expect("bob");
    let _alice = says_hello(&network).await;

    timeout(Duration::from_secs(10), bobs.writing.notified())
        .await
        .expect("bob never wrote the message down");
    drop(bob);
    let _turn = timeout(A_SLOW_DISK * 5, bobs.turn.lock())
        .await
        .expect("the stopped ILM never gave the store back");
    let taken_in = bobs.store.get_pending_inbound().await.expect("read");
    assert_eq!(taken_in.len(), 1);
}

/// An app that is slow to take a message.
struct SlowApp(Arc<Notify>);

#[async_trait]
impl LocalDelivery<TestMessage> for SlowApp {
    async fn deliver(&self, _: TestMessage) -> Result<(), DeliveryError> {
        self.0.notify_one();
        sleep(A_SLOW_DISK * 3).await;
        Ok(())
    }
}

/// Whoever takes the store over waits for the one before to let go of it.
#[citadel_io::tokio::test]
async fn an_ilm_stopped_while_it_delivers_lets_go_of_its_store() {
    let network = InMemoryNetwork::new();
    let bobs = OneAtATime::new();
    let delivering = Arc::new(Notify::new());
    let app = SlowApp(delivering.clone());
    let wire = network.add_peer(BOB).await;
    let bob = ILM::new(bobs.clone(), app, wire, IlmOptions::LEGACY, test_queues());
    let bob = bob.await.expect("bob");
    let _alice = says_hello(&network).await;

    timeout(Duration::from_secs(10), delivering.notified())
        .await
        .expect("bob never gave the message to his app");
    drop(bob);
    for _ in 0..50 {
        if Arc::strong_count(&bobs.turn) == 1 {
            return;
        }
        sleep(Duration::from_millis(100)).await;
    }
    panic!("the stopped ILM still holds its store");
}
