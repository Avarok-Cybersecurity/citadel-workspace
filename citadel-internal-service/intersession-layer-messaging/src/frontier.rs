//! The tracker's two frontiers and the rules that keep them honest.
//!
//! * The DELIVERY frontier (`last_delivered`) moves only through
//!   [`MessageTracker::commit_frontier`], which writes it in the same backend
//!   operation that removes the delivered rows.
//! * The ACKNOWLEDGED frontier (`last_acked`) only ever moves up. A recovery
//!   may forget what was SENT, so unacknowledged messages go out again, but it
//!   never forgets what was acknowledged: that is what kept a stall from
//!   re-sending messages the peer already had.

use crate::message_tracker::MessageTracker;
use crate::{Backend, BackendError, MessageMetadata};
use std::collections::HashMap;

fn encode<M: MessageMetadata, T: serde::Serialize>(
    what: &str,
    value: &T,
) -> Result<Vec<u8>, BackendError<M>> {
    bincode2::serialize(value)
        .map_err(|err| BackendError::StorageError(format!("serialising {what}: {err}")))
}

impl<M, B> MessageTracker<M, B>
where
    M: MessageMetadata,
    B: Backend<M>,
{
    /// Remove `remove` from the inbound queue and advance the delivery
    /// frontier for `peer` to `through`, as ONE backend operation.
    ///
    /// The frontier never moves backwards: a `through` at or below it changes
    /// nothing but the removal. The in-memory frontier moves only after the
    /// store accepted the commit, so a failed commit leaves memory, store and
    /// queue all saying the message is undelivered -- and it is delivered
    /// again, which the layer above absorbs by message id. Acknowledging
    /// before this succeeds would be worse: the sender would drop a message
    /// whose delivery the store does not record.
    ///
    /// Returns whether the frontier advanced.
    pub(crate) async fn commit_frontier(
        &self,
        peer: M::PeerId,
        through: M::MessageId,
        remove: &[M::MessageId],
    ) -> Result<bool, BackendError<M>> {
        let _serialised = self.commit_lock.lock().await;
        let advances = self
            .last_delivered
            .get(&peer)
            .map(|current| through > *current)
            .unwrap_or(true);
        if !advances && remove.is_empty() {
            return Ok(false);
        }
        let mut values: Vec<(&str, Vec<u8>)> = Vec::new();
        let certain = match advances {
            true => self.certain(&peer)?,
            false => None,
        };
        if advances {
            let mut next: HashMap<M::PeerId, M::MessageId> = self
                .last_delivered
                .iter()
                .map(|entry| (*entry.key(), *entry.value()))
                .collect();
            next.insert(peer, through);
            values.push(("last_delivered", encode::<M, _>("last_delivered", &next)?));
        }
        values.extend(certain);
        self.backend.commit_inbound(peer, remove, &values).await?;
        if advances {
            self.in_doubt.remove(&peer);
            self.last_delivered.insert(peer, through);
        }
        Ok(advances)
    }

    /// Forget what was sent to `peer` so every unacknowledged message is sent
    /// again, and close its window to one until it acknowledges something new.
    ///
    /// `last_acked` is deliberately left alone. Both callers -- a peer that
    /// came back with fresh state, and a link silent for
    /// `MAX_CONSECUTIVE_BLOCKS` -- used to clear it too, which made every
    /// message the peer had already confirmed sendable again.
    pub(crate) async fn reset_for_resend(&self, peer: M::PeerId) -> Result<(), BackendError<M>> {
        self.probing.insert(peer, ());
        self.last_sent.remove(&peer);
        let bytes = encode::<M, _>("last_sent", &self.last_sent)?;
        self.backend.store_value("last_sent", &bytes).await
    }

    /// Whether more than one message may be in flight to `peer`.
    ///
    /// Closed until the peer has acknowledged something, and again after a
    /// reset: a receiver with no delivery frontier for us takes the lowest id
    /// it holds as the start of the run, which is only sound while one message
    /// is in flight.
    pub(crate) fn window_open(&self, peer: &M::PeerId) -> bool {
        self.last_acked.contains_key(peer) && !self.probing.contains_key(peer)
    }

    /// Record that no message toward `peer` will ever carry an id at or below
    /// `through`, so the peer may move its frontier past them (skip.rs).
    /// Returns whether that is news. Ids
    /// vacated when unsent rows were renumbered past a frontier (renumber.rs);
    /// an older build wrote the same record when its outbound TTL dropped rows,
    /// and the notice for such a record is still sent until it is acknowledged.
    pub(crate) async fn record_vacated_through(
        &self,
        peer: M::PeerId,
        through: M::MessageId,
    ) -> Result<bool, BackendError<M>> {
        let stale = self
            .expired_through
            .get(&peer)
            .map(|current| through <= *current)
            .unwrap_or(false);
        if stale {
            return Ok(false);
        }
        self.expired_through.insert(peer, through);
        let bytes = encode::<M, _>("expired_through", &self.expired_through)?;
        self.backend.store_value("expired_through", &bytes).await?;
        Ok(true)
    }

    /// The expiry `peer` has not yet acknowledged, if any. Cleared by the
    /// cumulative ACK the peer sends once it has moved its frontier past it.
    pub(crate) fn outstanding_skip(&self, peer: &M::PeerId) -> Option<M::MessageId> {
        let through = self.expired_through.get(peer).map(|v| *v)?;
        match self.last_acked.get(peer).map(|v| *v) {
            Some(acked) if acked >= through => None,
            _ => Some(through),
        }
    }

    /// Forget the receipts of inbound rows that were dropped undelivered, so
    /// their retransmissions are stored again rather than taken for
    /// duplicates of messages this node no longer has.
    pub(crate) fn forget_receipts(&self, peer: M::PeerId, ids: &[M::MessageId]) {
        for id in ids {
            self.received_messages.remove(&(peer, *id));
        }
    }
}

#[cfg(all(test, feature = "testing"))]
mod tests {
    use crate::message_tracker::MessageTracker;
    use crate::testing::{InMemoryBackend, TestMessage};
    use std::sync::Arc;

    const PEER: usize = 1;

    async fn tracker() -> MessageTracker<TestMessage, InMemoryBackend<TestMessage>> {
        MessageTracker::new(Arc::new(InMemoryBackend::<TestMessage>::new()))
            .await
            .expect("tracker")
    }

    /// A recovery may re-send what was never acknowledged, never what was.
    #[citadel_io::tokio::test]
    async fn a_reset_never_lowers_the_acknowledged_frontier() {
        let tracker = tracker().await;
        tracker.update_ack(PEER, 5).await.expect("ack 5");
        tracker.mark_sent(PEER, 7).await.expect("sent 7");

        tracker.reset_for_resend(PEER).await.expect("reset");

        assert!(
            !tracker.can_send(&PEER, &3),
            "an id the peer acknowledged became sendable again after a reset"
        );
        assert!(
            tracker.can_send(&PEER, &6),
            "an unacknowledged id must be sendable again after a reset"
        );
        assert!(
            !tracker.window_open(&PEER),
            "the window must close to one until the peer acknowledges again"
        );
        tracker.update_ack(PEER, 6).await.expect("ack 6");
        assert!(tracker.window_open(&PEER), "a new ACK reopens the window");
    }

    /// The frontier only advances when the store took the commit.
    #[citadel_io::tokio::test]
    async fn a_commit_moves_the_frontier_once_and_only_upwards() {
        let tracker = tracker().await;
        assert!(tracker.commit_frontier(PEER, 4, &[4]).await.expect("4"));
        assert!(!tracker.commit_frontier(PEER, 2, &[]).await.expect("2"));
        assert_eq!(tracker.last_delivered.get(&PEER).map(|v| *v), Some(4));
    }
}
