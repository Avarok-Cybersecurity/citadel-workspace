//! A backend that delegates to the in-memory one and fails chosen operations
//! on demand, for tests about what ILM does when the store refuses.

use super::InMemoryBackend;
use crate::backend::{QueueKind, Queued};
use crate::{Backend, BackendError, MessageMetadata};
use async_trait::async_trait;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

/// Which operation a [`FlakyBackend`] refuses while armed.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum Fault {
    StoreInbound,
    CommitInbound,
}

#[derive(Clone)]
pub struct FlakyBackend<M: MessageMetadata> {
    pub inner: InMemoryBackend<M>,
    store_inbound_fails: Arc<AtomicBool>,
    commit_inbound_fails: Arc<AtomicBool>,
}

impl<M: MessageMetadata> FlakyBackend<M> {
    pub fn new() -> Self {
        Self {
            inner: InMemoryBackend::new(),
            store_inbound_fails: Arc::default(),
            commit_inbound_fails: Arc::default(),
        }
    }

    fn flag(&self, fault: Fault) -> &AtomicBool {
        match fault {
            Fault::StoreInbound => &self.store_inbound_fails,
            Fault::CommitInbound => &self.commit_inbound_fails,
        }
    }

    pub fn arm(&self, fault: Fault) {
        self.flag(fault).store(true, Ordering::SeqCst);
    }

    pub fn disarm(&self, fault: Fault) {
        self.flag(fault).store(false, Ordering::SeqCst);
    }

    fn refuse(&self, fault: Fault) -> Result<(), BackendError<M>> {
        if self.flag(fault).load(Ordering::SeqCst) {
            Err(BackendError::StorageError(format!("injected {fault:?}")))
        } else {
            Ok(())
        }
    }
}

impl<M: MessageMetadata> Default for FlakyBackend<M> {
    fn default() -> Self {
        Self::new()
    }
}

#[async_trait]
impl<M: MessageMetadata + Clone + Send + Sync + 'static> Backend<M> for FlakyBackend<M> {
    async fn store_outbound(&self, message: M) -> Result<(), BackendError<M>> {
        self.inner.store_outbound(message).await
    }
    async fn store_inbound(&self, message: M) -> Result<(), BackendError<M>> {
        self.refuse(Fault::StoreInbound)?;
        self.inner.store_inbound(message).await
    }
    async fn clear_message_inbound(
        &self,
        peer_id: M::PeerId,
        message_id: M::MessageId,
    ) -> Result<(), BackendError<M>> {
        self.inner.clear_message_inbound(peer_id, message_id).await
    }
    async fn clear_message_outbound(
        &self,
        peer_id: M::PeerId,
        message_id: M::MessageId,
    ) -> Result<(), BackendError<M>> {
        self.inner.clear_message_outbound(peer_id, message_id).await
    }
    async fn clear_messages_outbound(
        &self,
        peer_id: M::PeerId,
        message_ids: &[M::MessageId],
    ) -> Result<(), BackendError<M>> {
        self.inner
            .clear_messages_outbound(peer_id, message_ids)
            .await
    }
    async fn get_pending_outbound(&self) -> Result<Vec<M>, BackendError<M>> {
        self.inner.get_pending_outbound().await
    }
    async fn get_pending_inbound(&self) -> Result<Vec<M>, BackendError<M>> {
        self.inner.get_pending_inbound().await
    }
    async fn get_queued(&self, queue: QueueKind) -> Result<Vec<Queued<M>>, BackendError<M>> {
        self.inner.get_queued(queue).await
    }
    async fn commit_inbound(
        &self,
        peer_id: M::PeerId,
        message_ids: &[M::MessageId],
        values: &[(&str, Vec<u8>)],
    ) -> Result<(), BackendError<M>> {
        self.refuse(Fault::CommitInbound)?;
        self.inner
            .commit_inbound(peer_id, message_ids, values)
            .await
    }
    async fn store_values_batched(
        &self,
        entries: &[(&str, Vec<u8>)],
    ) -> Result<(), BackendError<M>> {
        self.inner.store_values_batched(entries).await
    }
    async fn store_value(&self, key: &str, value: &[u8]) -> Result<(), BackendError<M>> {
        self.inner.store_value(key, value).await
    }
    async fn load_value(&self, key: &str) -> Result<Option<Vec<u8>>, BackendError<M>> {
        self.inner.load_value(key).await
    }
}
