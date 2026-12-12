//! A store whose process ends at a chosen write: that write and everything after it never
//! happens and never returns. What was written before is there for the next process.
//!
//! It can also save slowly, and say which keys were written through it.
//!
//! Writes are counted as the agent's LocalDB makes them: one per key, so a batch of two is two.

use async_trait::async_trait;
use intersession_layer_messaging::testing::InMemoryBackend;
use intersession_layer_messaging::{Backend, BackendError, MessageMetadata, QueueKind, Queued};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

#[derive(Clone)]
pub struct Mortal<M: MessageMetadata> {
    pub disk: InMemoryBackend<M>,
    writes_left: Arc<Mutex<usize>>,
    dead: Arc<AtomicBool>,
    /// How long saving a message takes.
    pub saving_takes: Arc<Mutex<Duration>>,
    /// The keys written through this handle, in order.
    pub keys_written: Arc<Mutex<Vec<String>>>,
}

impl<M: MessageMetadata + Clone> Mortal<M> {
    /// Lives for `writes` writes.
    pub fn new(disk: &InMemoryBackend<M>, writes: usize) -> Self {
        Self {
            disk: disk.clone(),
            writes_left: Arc::new(Mutex::new(writes)),
            dead: Arc::default(),
            saving_takes: Arc::default(),
            keys_written: Arc::default(),
        }
    }

    /// Ends now: nothing more is read or written, and nothing returns.
    pub fn die(&self) {
        self.dead.store(true, Ordering::SeqCst);
    }

    pub fn wrote(&self, key: &str) -> bool {
        self.keys_written
            .lock()
            .expect("keys")
            .iter()
            .any(|k| k == key)
    }

    pub fn is_dead(&self) -> bool {
        self.dead.load(Ordering::SeqCst)
    }

    async fn alive(&self) {
        if self.is_dead() {
            std::future::pending::<()>().await;
        }
    }

    async fn write(&self) {
        self.alive().await;
        {
            let mut left = self.writes_left.lock().expect("the count");
            match left.checked_sub(1) {
                Some(rest) => *left = rest,
                None => self.dead.store(true, Ordering::SeqCst),
            }
        }
        self.alive().await;
    }
}

type Done<M> = Result<(), BackendError<M>>;

#[async_trait]
impl<M: MessageMetadata + Clone + Send + Sync + 'static> Backend<M> for Mortal<M> {
    async fn store_outbound(&self, message: M) -> Done<M> {
        self.write().await;
        let takes = *self.saving_takes.lock().expect("delay");
        citadel_io::tokio::time::sleep(takes).await;
        self.disk.store_outbound(message).await
    }
    async fn store_inbound(&self, message: M) -> Done<M> {
        self.write().await;
        self.disk.store_inbound(message).await
    }
    async fn clear_message_inbound(&self, peer: M::PeerId, id: M::MessageId) -> Done<M> {
        self.write().await;
        self.disk.clear_message_inbound(peer, id).await
    }
    async fn clear_message_outbound(&self, peer: M::PeerId, id: M::MessageId) -> Done<M> {
        self.write().await;
        self.disk.clear_message_outbound(peer, id).await
    }
    async fn clear_messages_outbound(&self, peer: M::PeerId, ids: &[M::MessageId]) -> Done<M> {
        for id in ids {
            self.clear_message_outbound(peer, *id).await?;
        }
        Ok(())
    }
    async fn get_pending_outbound(&self) -> Result<Vec<M>, BackendError<M>> {
        self.alive().await;
        self.disk.get_pending_outbound().await
    }
    async fn get_pending_inbound(&self) -> Result<Vec<M>, BackendError<M>> {
        self.alive().await;
        self.disk.get_pending_inbound().await
    }
    async fn get_queued(&self, queue: QueueKind) -> Result<Vec<Queued<M>>, BackendError<M>> {
        self.alive().await;
        self.disk.get_queued(queue).await
    }
    async fn commit_inbound(
        &self,
        peer: M::PeerId,
        ids: &[M::MessageId],
        values: &[(&str, Vec<u8>)],
    ) -> Done<M> {
        self.store_values_batched(values).await?;
        for id in ids {
            self.clear_message_inbound(peer, *id).await?;
        }
        Ok(())
    }
    async fn store_values_batched(&self, entries: &[(&str, Vec<u8>)]) -> Done<M> {
        for (key, value) in entries {
            self.store_value(key, value).await?;
        }
        Ok(())
    }
    async fn store_value(&self, key: &str, value: &[u8]) -> Done<M> {
        self.write().await;
        self.keys_written
            .lock()
            .expect("keys")
            .push(key.to_string());
        self.disk.store_value(key, value).await
    }
    async fn load_value(&self, key: &str) -> Result<Option<Vec<u8>>, BackendError<M>> {
        self.alive().await;
        self.disk.load_value(key).await
    }
}
