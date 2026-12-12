//! The in-memory backend the tests run against, and their queue limits.

use crate::backend::{QueueKind, Queued};
use crate::queues::QueueLimits;
use crate::{platform_timestamp_millis, Backend, BackendError, MessageMetadata};
use async_trait::async_trait;
use citadel_io::tokio::sync::RwLock;
use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

/// The limits a test gets unless it is about the limits.
///
/// Per peer 1024, the production cap before it became configuration, so the
/// backpressure tests pin the same number; total four peers' worth; the inbound
/// TTL an hour, so nothing expires unless a test asks for a short one.
pub const TEST_LIMITS: QueueLimits = match QueueLimits::new(1024, 4096, Duration::from_secs(3600)) {
    Ok(limits) => limits,
    Err(_) => panic!("TEST_LIMITS must be valid"),
};

type Mailbox<M> = Arc<
    RwLock<
        HashMap<
            (
                <M as MessageMetadata>::PeerId,
                <M as MessageMetadata>::MessageId,
            ),
            (M, u64),
        >,
    >,
>;

/// Both queues and the key/value state, in memory on every target.
///
/// Never the filesystem: a blocking write on a tokio worker stalled whatever
/// task was parked behind it. Clones share state through the `Arc`s.
#[derive(Clone)]
pub struct InMemoryBackend<M: MessageMetadata> {
    outbound: Mailbox<M>,
    inbound: Mailbox<M>,
    /// Reads of the queues: how a test sees a loop that should have stopped.
    reads: Arc<AtomicUsize>,
    /// Outbound-clear OPERATIONS, one per call however many ids it clears.
    clear_ops: Arc<AtomicUsize>,
    /// Key/value store OPERATIONS, one per call however many keys it writes.
    store_ops: Arc<AtomicUsize>,
    /// Inbound commit OPERATIONS (`commit_inbound`).
    commit_ops: Arc<AtomicUsize>,
    key_value_store: Arc<RwLock<HashMap<String, Vec<u8>>>>,
}

impl<M: MessageMetadata> InMemoryBackend<M> {
    pub fn new() -> Self {
        Self {
            outbound: Arc::default(),
            inbound: Arc::default(),
            reads: Arc::default(),
            clear_ops: Arc::default(),
            store_ops: Arc::default(),
            commit_ops: Arc::default(),
            key_value_store: Arc::default(),
        }
    }

    pub fn store_ops(&self) -> usize {
        self.store_ops.load(Ordering::Relaxed)
    }

    pub fn clear_ops(&self) -> usize {
        self.clear_ops.load(Ordering::Relaxed)
    }

    pub fn commit_ops(&self) -> usize {
        self.commit_ops.load(Ordering::Relaxed)
    }

    pub fn reads(&self) -> usize {
        self.reads.load(Ordering::Relaxed)
    }

    /// The raw tracker value stored under `key`.
    pub async fn value(&self, key: &str) -> Option<Vec<u8>> {
        self.key_value_store.read().await.get(key).cloned()
    }

    /// Another store that holds what this one does now, and nothing after.
    pub async fn copy(&self) -> Self
    where
        M: Clone,
    {
        Self {
            outbound: Arc::new(RwLock::new(self.outbound.read().await.clone())),
            inbound: Arc::new(RwLock::new(self.inbound.read().await.clone())),
            key_value_store: Arc::new(RwLock::new(self.key_value_store.read().await.clone())),
            ..Self::new()
        }
    }

    async fn insert(mailbox: &Mailbox<M>, key: (M::PeerId, M::MessageId), message: M) {
        let stamped = (message, platform_timestamp_millis());
        if mailbox.write().await.insert(key, stamped).is_some() {
            log::warn!(target: "ism", "Overwriting a queued message peer={}/id={}", key.0, key.1);
        }
    }

    async fn remove(mailbox: &Mailbox<M>, peer: M::PeerId, ids: &[M::MessageId]) {
        let mut rows = mailbox.write().await;
        for id in ids {
            if rows.remove(&(peer, *id)).is_none() {
                log::warn!(target: "ism", "No queued message to clear peer={peer}/id={id}");
            }
        }
    }

    async fn list(&self, mailbox: &Mailbox<M>) -> Vec<Queued<M>>
    where
        M: Clone,
    {
        self.reads.fetch_add(1, Ordering::Relaxed);
        mailbox
            .read()
            .await
            .values()
            .map(|(message, queued_at_ms)| Queued {
                message: message.clone(),
                queued_at_ms: *queued_at_ms,
            })
            .collect()
    }
}

impl<M: MessageMetadata> Default for InMemoryBackend<M> {
    fn default() -> Self {
        Self::new()
    }
}

#[async_trait]
impl<M: MessageMetadata + Clone + Send + Sync + 'static> Backend<M> for InMemoryBackend<M> {
    async fn store_outbound(&self, message: M) -> Result<(), BackendError<M>> {
        let key = (message.destination_id(), message.message_id());
        Self::insert(&self.outbound, key, message).await;
        Ok(())
    }

    async fn store_inbound(&self, message: M) -> Result<(), BackendError<M>> {
        let key = (message.source_id(), message.message_id());
        Self::insert(&self.inbound, key, message).await;
        Ok(())
    }

    async fn clear_message_inbound(
        &self,
        peer_id: M::PeerId,
        message_id: M::MessageId,
    ) -> Result<(), BackendError<M>> {
        Self::remove(&self.inbound, peer_id, &[message_id]).await;
        Ok(())
    }

    async fn clear_message_outbound(
        &self,
        peer_id: M::PeerId,
        message_id: M::MessageId,
    ) -> Result<(), BackendError<M>> {
        self.clear_ops.fetch_add(1, Ordering::Relaxed);
        Self::remove(&self.outbound, peer_id, &[message_id]).await;
        Ok(())
    }

    async fn clear_messages_outbound(
        &self,
        peer_id: M::PeerId,
        message_ids: &[M::MessageId],
    ) -> Result<(), BackendError<M>> {
        self.clear_ops.fetch_add(1, Ordering::Relaxed);
        Self::remove(&self.outbound, peer_id, message_ids).await;
        Ok(())
    }

    async fn get_pending_outbound(&self) -> Result<Vec<M>, BackendError<M>> {
        let rows = self.list(&self.outbound).await;
        Ok(rows.into_iter().map(|row| row.message).collect())
    }

    async fn get_pending_inbound(&self) -> Result<Vec<M>, BackendError<M>> {
        let rows = self.list(&self.inbound).await;
        Ok(rows.into_iter().map(|row| row.message).collect())
    }

    async fn get_queued(&self, queue: QueueKind) -> Result<Vec<Queued<M>>, BackendError<M>> {
        Ok(match queue {
            QueueKind::Outbound => self.list(&self.outbound).await,
            QueueKind::Inbound => self.list(&self.inbound).await,
        })
    }

    /// Atomic: both locks are held across the row removal and the writes.
    async fn commit_inbound(
        &self,
        peer_id: M::PeerId,
        message_ids: &[M::MessageId],
        values: &[(&str, Vec<u8>)],
    ) -> Result<(), BackendError<M>> {
        self.commit_ops.fetch_add(1, Ordering::Relaxed);
        let mut store = self.key_value_store.write().await;
        let mut inbound = self.inbound.write().await;
        for (key, value) in values {
            store.insert(key.to_string(), value.clone());
        }
        for id in message_ids {
            inbound.remove(&(peer_id, *id));
        }
        Ok(())
    }

    async fn store_values_batched(
        &self,
        entries: &[(&str, Vec<u8>)],
    ) -> Result<(), BackendError<M>> {
        self.store_ops.fetch_add(1, Ordering::Relaxed);
        let mut store = self.key_value_store.write().await;
        for (key, value) in entries {
            store.insert(key.to_string(), value.clone());
        }
        Ok(())
    }

    async fn store_value(&self, key: &str, value: &[u8]) -> Result<(), BackendError<M>> {
        self.store_ops.fetch_add(1, Ordering::Relaxed);
        let mut store = self.key_value_store.write().await;
        store.insert(key.to_string(), value.to_vec());
        Ok(())
    }

    async fn load_value(&self, key: &str) -> Result<Option<Vec<u8>>, BackendError<M>> {
        Ok(self.value(key).await)
    }
}
