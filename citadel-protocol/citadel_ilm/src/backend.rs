//! What ILM needs from storage: the two message queues and the tracker's
//! key/value state.
//!
//! Each local client that uses a backend needs a backend of its own, so the
//! message trackers of two clients never collide.

use crate::{BackendError, MessageMetadata};
use async_trait::async_trait;

/// Which of the two queues a row belongs to.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub enum QueueKind {
    /// Messages this node has accepted for sending and the peer has not yet acknowledged.
    Outbound,
    /// Messages that arrived and have not yet been handed to the application.
    Inbound,
}

/// One queued message and when the backend stored it.
///
/// `queued_at_ms` is milliseconds since the unix epoch, stamped by the backend
/// when the row was written (`crate::platform_timestamp_millis`). It is what
/// the queue TTLs are measured from, so it must survive a restart with the row.
#[derive(Clone, Debug)]
pub struct Queued<M> {
    pub message: M,
    pub queued_at_ms: u64,
}

#[async_trait]
#[auto_impl::auto_impl(&, Arc, Box)]
pub trait Backend<M: MessageMetadata>: Send + Sync {
    /// Store one outbound row, stamped with the time it was stored.
    async fn store_outbound(&self, message: M) -> Result<(), BackendError<M>>;
    /// Store one inbound row, stamped with the time it was stored.
    async fn store_inbound(&self, message: M) -> Result<(), BackendError<M>>;
    async fn clear_message_inbound(
        &self,
        peer_id: M::PeerId,
        message_id: M::MessageId,
    ) -> Result<(), BackendError<M>>;
    async fn clear_message_outbound(
        &self,
        peer_id: M::PeerId,
        message_id: M::MessageId,
    ) -> Result<(), BackendError<M>>;
    /// Clear several outbound messages for one peer in ONE operation.
    ///
    /// Deliberately has no default implementation. A default that looped over
    /// `clear_message_outbound` would compile everywhere and leave every
    /// backend on the slow path -- which is the bug this exists to remove, and
    /// nothing would have said so. Acknowledgement here is cumulative, so a
    /// single ACK routinely covers a whole send window.
    async fn clear_messages_outbound(
        &self,
        peer_id: M::PeerId,
        message_ids: &[M::MessageId],
    ) -> Result<(), BackendError<M>>;
    async fn get_pending_outbound(&self) -> Result<Vec<M>, BackendError<M>>;
    async fn get_pending_inbound(&self) -> Result<Vec<M>, BackendError<M>>;
    /// Every row of one queue with the time it was stored.
    ///
    /// No default: a backend that cannot say how old a row is cannot have a
    /// TTL enforced on it, and a default answering "just now" would make every
    /// queue immortal without anything saying so.
    async fn get_queued(&self, queue: QueueKind) -> Result<Vec<Queued<M>>, BackendError<M>>;

    /// Remove inbound rows from `peer_id` and write tracker values, as ONE
    /// operation.
    ///
    /// This is the store side of a delivery: the delivered row leaves the
    /// queue and the durable delivery frontier advances together. Done as two
    /// writes, a failure or crash between them leaves the store saying one
    /// thing and the queue another. `values` may be empty (rows removed without
    /// a frontier change, as inbound expiry does) and so may `message_ids`.
    ///
    /// A backend whose store has no transactions must order the effects so
    /// that every crash point is safe: the VALUES first, then the row removal.
    /// A row at or below the durable frontier is recognised as already
    /// delivered on the next pass, re-acknowledged and cleared; a frontier
    /// below a removed row would lose that message. No default, for the same
    /// reason as `clear_messages_outbound`.
    async fn commit_inbound(
        &self,
        peer_id: M::PeerId,
        message_ids: &[M::MessageId],
        values: &[(&str, Vec<u8>)],
    ) -> Result<(), BackendError<M>>;

    // Simple K/V interface for tracker state
    async fn store_value(&self, key: &str, value: &[u8]) -> Result<(), BackendError<M>>;
    async fn load_value(&self, key: &str) -> Result<Option<Vec<u8>>, BackendError<M>>;

    /// Store several key/value pairs in ONE operation.
    ///
    /// Deliberately has no default implementation, for the same reason as
    /// `clear_messages_outbound`: a default that looped over `store_value`
    /// would compile everywhere and leave every backend paying a round trip per
    /// key. Every arriving message writes the receipt map and the per-peer
    /// high-water mark inline in the single sequential listener, so each extra
    /// round trip is another window in which inbound processing waits.
    async fn store_values_batched(
        &self,
        entries: &[(&str, Vec<u8>)],
    ) -> Result<(), BackendError<M>>;

    /// Load multiple values in a single batched operation.
    /// Default implementation calls load_value() sequentially for backwards compatibility.
    /// Implementations should override this with a batched network call to avoid
    /// sequential await blocking (especially important in WASM where async yields
    /// can block the JavaScript event loop).
    async fn load_values_batched(
        &self,
        keys: &[&str],
    ) -> Result<Vec<Option<Vec<u8>>>, BackendError<M>> {
        let mut results = Vec::with_capacity(keys.len());
        for key in keys {
            results.push(self.load_value(key).await?);
        }
        Ok(results)
    }
}
