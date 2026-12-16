//! A session ends and starts again while a message is still being sent through the old
//! instance. The two share a store, so they must not give out one number twice: the second
//! message saved under it would replace the first.

use async_trait::async_trait;
use citadel_io::tokio::sync::Notify;
use intersession_layer_messaging::testing::{
    test_queues, InMemoryBackend, InMemoryNetwork, TestMessage,
};
use intersession_layer_messaging::{
    Backend, BackendError, IlmOptions, MessageMetadata, NetworkError, QueueKind, Queued, Queues,
    ILM,
};
use std::sync::Arc;
use std::time::Duration;

const ALICE: usize = 1;
const BOB: usize = 2;

type Done = Result<(), BackendError<TestMessage>>;

/// A store that is slow to save a message.
#[derive(Clone)]
struct Slow {
    disk: InMemoryBackend<TestMessage>,
    saving: Arc<Notify>,
}

#[async_trait]
impl Backend<TestMessage> for Slow {
    async fn store_outbound(&self, message: TestMessage) -> Done {
        self.saving.notify_one();
        citadel_io::tokio::time::sleep(Duration::from_millis(300)).await;
        self.disk.store_outbound(message).await
    }
    async fn store_inbound(&self, message: TestMessage) -> Done {
        self.disk.store_inbound(message).await
    }
    async fn clear_message_inbound(&self, peer: usize, id: usize) -> Done {
        self.disk.clear_message_inbound(peer, id).await
    }
    async fn clear_message_outbound(&self, peer: usize, id: usize) -> Done {
        self.disk.clear_message_outbound(peer, id).await
    }
    async fn clear_messages_outbound(&self, peer: usize, ids: &[usize]) -> Done {
        self.disk.clear_messages_outbound(peer, ids).await
    }
    async fn get_pending_outbound(&self) -> Result<Vec<TestMessage>, BackendError<TestMessage>> {
        self.disk.get_pending_outbound().await
    }
    async fn get_pending_inbound(&self) -> Result<Vec<TestMessage>, BackendError<TestMessage>> {
        self.disk.get_pending_inbound().await
    }
    async fn get_queued(
        &self,
        queue: QueueKind,
    ) -> Result<Vec<Queued<TestMessage>>, BackendError<TestMessage>> {
        self.disk.get_queued(queue).await
    }
    async fn commit_inbound(&self, peer: usize, ids: &[usize], values: &[(&str, Vec<u8>)]) -> Done {
        self.disk.commit_inbound(peer, ids, values).await
    }
    async fn store_values_batched(&self, entries: &[(&str, Vec<u8>)]) -> Done {
        self.disk.store_values_batched(entries).await
    }
    async fn store_value(&self, key: &str, value: &[u8]) -> Done {
        self.disk.store_value(key, value).await
    }
    async fn load_value(&self, key: &str) -> Result<Option<Vec<u8>>, BackendError<TestMessage>> {
        self.disk.load_value(key).await
    }
}

#[citadel_io::tokio::test]
async fn a_message_sent_through_the_old_instance_is_not_replaced() {
    let store = Slow {
        disk: InMemoryBackend::new(),
        saving: Arc::default(),
    };
    let queues: Queues<TestMessage> = test_queues();
    let network = InMemoryNetwork::<TestMessage>::new();
    let alice = || async {
        let (app, _inbox) = citadel_io::tokio::sync::mpsc::unbounded_channel();
        let wire = network.add_peer(ALICE).await;
        let options = IlmOptions::LEGACY;
        ILM::new(store.clone(), app, wire, options, queues.clone())
            .await
            .expect("alice")
    };

    let old = Arc::new(alice().await);
    let sender = old.clone();
    let first = citadel_io::tokio::spawn(async move { sender.send_to(BOB, vec![1]).await });
    store.saving.notified().await;
    let new = alice().await;
    new.send_to(BOB, vec![2]).await.expect("the new one sends");
    first
        .await
        .expect("joined")
        .expect("the old one accepted it");

    // From here on only the new one numbers: the caller is told, not left with a lost message.
    let refused = old.send_to(BOB, vec![3]).await;
    assert!(matches!(refused, Err(NetworkError::SystemShutdown)));

    let mut queued = store.disk.get_pending_outbound().await.expect("read");
    queued.sort_by_key(|m| m.message_id());
    let bytes: Vec<u8> = queued.iter().flat_map(|m| m.contents().clone()).collect();
    assert_eq!(bytes, vec![1, 2]);
}
