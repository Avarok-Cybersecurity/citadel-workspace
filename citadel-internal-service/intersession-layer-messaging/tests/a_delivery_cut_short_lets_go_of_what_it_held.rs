//! An instance stopped in the middle of a delivery lets go of everything the delivery held.
//!
//! The four loops run in one task, which ends as soon as any of them does. The others were then
//! still suspended where they were, inside the task that went on to its shutdown. That shutdown
//! takes the delivery's own lock, which a suspended delivery holds: the task waited on itself for
//! ever, and kept whatever else the delivery had taken. In the agent that is the conversation's
//! lock, so after a sign-out just as a message arrived, the account's next ILM could not
//! deliver, or acknowledge, anything in that conversation until the agent was restarted.
//!
//! Control: in `spawn_background_tasks`, end the block that holds the loops after the shutdown
//! instead of before it.

use async_trait::async_trait;
use citadel_io::tokio::sync::{mpsc, Mutex, Notify};
use citadel_io::tokio::time::timeout;
use intersession_layer_messaging::local_delivery::LocalDelivery;
use intersession_layer_messaging::testing::{
    test_queues, InMemoryBackend, InMemoryNetwork, TestMessage,
};
use intersession_layer_messaging::{DeliveryError, IlmOptions, MessageMetadata, ILM};
use std::sync::Arc;
use std::time::Duration;

const ALICE: usize = 1;
const BOB: usize = 2;
const PATIENCE: Duration = Duration::from_secs(10);

/// What an application writes to under a lock that outlives any one ILM.
#[derive(Clone)]
struct Conversation {
    lock: Arc<Mutex<()>>,
    taken: Arc<Notify>,
    /// Set in the first instance: its write never ends by itself.
    slow: bool,
    written: mpsc::UnboundedSender<Vec<u8>>,
}

#[async_trait]
impl LocalDelivery<TestMessage> for Conversation {
    async fn deliver(&self, message: TestMessage) -> Result<(), DeliveryError> {
        let _held = self.lock.lock().await;
        self.taken.notify_one();
        if self.slow {
            std::future::pending::<()>().await;
        }
        self.written
            .send(message.contents().to_vec())
            .map_err(|_| DeliveryError::ChannelClosed)
    }
}

#[citadel_io::tokio::test]
async fn the_next_instance_delivers_the_message() {
    let network = InMemoryNetwork::<TestMessage>::new();
    let store = InMemoryBackend::<TestMessage>::new();
    let (written, mut inbox) = mpsc::unbounded_channel();
    let bobs = Conversation {
        lock: Arc::default(),
        taken: Arc::default(),
        slow: true,
        written,
    };
    let bob = |conversation: Conversation| async {
        let wire = network.add_peer(BOB).await;
        let options = IlmOptions::LEGACY;
        ILM::new(store.clone(), conversation, wire, options, test_queues())
            .await
            .expect("bob")
    };
    let first = bob(bobs.clone()).await;

    let (to_alice, _alices) = mpsc::unbounded_channel::<TestMessage>();
    let wire = network.add_peer(ALICE).await;
    let alice = ILM::new(
        InMemoryBackend::new(),
        to_alice,
        wire,
        IlmOptions::LEGACY,
        test_queues(),
    )
    .await
    .expect("alice");
    alice.send_to(BOB, b"hello".to_vec()).await.expect("queued");
    timeout(PATIENCE, bobs.taken.notified())
        .await
        .expect("the delivery began");
    drop(first);

    let _second = bob(Conversation {
        slow: false,
        ..bobs.clone()
    })
    .await;
    let delivered = timeout(PATIENCE, inbox.recv()).await;
    assert_eq!(
        delivered.expect("the stopped instance still holds the conversation"),
        Some(b"hello".to_vec())
    );
}
