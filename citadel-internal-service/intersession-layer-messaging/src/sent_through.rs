//! What this node has actually sent, and minting ids past a peer's frontier.
//!
//! A Poll carries the peer's delivery frontier, which is taken as an implicit
//! cumulative ACK, and a cumulative ACK clears every queued row at or below it.
//! That is right for a row that was sent. For one that never left this node --
//! the peer's frontier is ahead of anything sent, because it was reached by a
//! numbering this node no longer follows -- it cleared a message nobody had
//! received, and the layer above was never told. `sent_through` is what tells
//! the two apart; a row covered without having been sent is renumbered past the
//! frontier and sent (renumber.rs), never cleared.

use crate::message_tracker::MessageTracker;
use crate::{Backend, BackendError, MessageMetadata};
use num::One;

impl<M, B> MessageTracker<M, B>
where
    M: MessageMetadata,
    B: Backend<M>,
{
    /// Loads `sent_through`, or seeds it once for a store written before it
    /// existed.
    ///
    /// The seed is the higher of `last_sent` and `last_acked`. An older build
    /// cleared every row at or below `last_acked` within one outbound cycle, so
    /// what that store still holds below it is only what a crash left, which
    /// was sent; taking it as unsent would send it again as a new message. The
    /// seed is persisted at once: on a later start `last_acked` may have been
    /// raised by a frontier this node never sent to, and must not be read as
    /// sent again. Where neither is known, nothing is taken as sent, so a
    /// covered row is renumbered and sent: a possible duplicate, which the
    /// layer above can recognise, over a possible loss, which nobody could.
    pub(crate) async fn adopt_sent_through(
        &mut self,
        stored: Option<dashmap::DashMap<M::PeerId, M::MessageId>>,
    ) -> Result<(), BackendError<M>> {
        if let Some(stored) = stored {
            self.sent_through = stored;
            for entry in self.last_sent.iter() {
                self.raise_sent_through(*entry.key(), *entry.value());
            }
            return Ok(());
        }
        for entry in self.last_sent.iter().chain(self.last_acked.iter()) {
            self.raise_sent_through(*entry.key(), *entry.value());
        }
        let bytes = bincode2::serialize(&self.sent_through)
            .map_err(|e| BackendError::StorageError(format!("serialising sent_through: {e}")))?;
        self.backend.store_value("sent_through", &bytes).await
    }

    /// Records, durably, that `id` is about to leave for `peer`: BEFORE it is
    /// handed to the transport. Recorded after, a frame could reach the peer
    /// while no store said it was sent -- a crash in between, or a replacement
    /// instance on the same store -- and the peer's ACK for it would read as
    /// another numbering's frontier: renumbered, and delivered twice. Recorded
    /// before, a frame that never left is one the head retransmission sends.
    pub(crate) async fn record_sending(
        &self,
        peer: M::PeerId,
        id: M::MessageId,
    ) -> Result<(), BackendError<M>> {
        self.raise_sent_through(peer, id);
        let bytes = bincode2::serialize(&self.sent_through)
            .map_err(|e| BackendError::StorageError(format!("serialising sent_through: {e}")))?;
        self.backend.store_value("sent_through", &bytes).await
    }

    /// Takes in what another instance on the same store recorded sending, before
    /// an ACK above what this one sent is read as another numbering's.
    pub(crate) async fn refresh_sent_through(&self) -> Result<(), BackendError<M>> {
        let Some(bytes) = self.backend.load_value("sent_through").await? else {
            return Ok(());
        };
        let stored: dashmap::DashMap<M::PeerId, M::MessageId> = bincode2::deserialize(&bytes)
            .map_err(|e| BackendError::StorageError(format!("reading sent_through: {e}")))?;
        for entry in stored.iter() {
            self.raise_sent_through(*entry.key(), *entry.value());
        }
        Ok(())
    }

    pub(crate) fn raise_sent_through(&self, peer: M::PeerId, id: M::MessageId) {
        let mut entry = self.sent_through.entry(peer).or_insert(id);
        if *entry < id {
            *entry = id;
        }
    }

    pub(crate) fn sent_through_of(&self, peer: &M::PeerId) -> Option<M::MessageId> {
        self.sent_through.get(peer).map(|v| *v)
    }

    /// The next id for `peer`, above `floor` when there is one: a renumbered
    /// row must land past the frontier that overtook it.
    pub(crate) async fn next_id_above(
        &self,
        peer: M::PeerId,
        floor: Option<M::MessageId>,
    ) -> Result<M::MessageId, BackendError<M>> {
        if let Some(floor) = floor {
            let least = floor + M::MessageId::one();
            let mut entry = self
                .next_unique_id
                .entry(peer)
                .or_insert_with(M::initial_message_id);
            if *entry < least {
                *entry = least;
            }
        }
        self.get_next_id(peer).await
    }

    /// Leaves every id used toward `peer` behind, whoever used it under this address: the next
    /// is from the clock (`initial_message_id`). Returns the last id that is left behind.
    pub(crate) async fn begin_anew(
        &self,
        peer: M::PeerId,
    ) -> Result<M::MessageId, BackendError<M>> {
        let vacant = {
            let mut entry = self.next_unique_id.entry(peer).or_default();
            let vacant = (*entry).max(M::initial_message_id());
            *entry = vacant + M::MessageId::one();
            vacant
        };
        let bytes = bincode2::serialize(&self.next_unique_id)
            .map_err(|e| BackendError::StorageError(format!("serialising next_unique_id: {e}")))?;
        self.backend.store_value("next_unique_id", &bytes).await?;
        Ok(vacant)
    }
}

/// Splits a peer's queued rows against what it acknowledged.
///
/// An ACK at or below `sent_through` is about this node's stream. One above it
/// cannot be -- nothing that high was ever sent -- so the peer's frontier was
/// reached by a numbering this node no longer follows, and it covers nothing:
/// even a row that was sent is unaccounted for, since the peer took it for a
/// duplicate of something it delivered under the other numbering.
///
/// * `covered`: at or below an ACK about this stream: reported and cleared.
/// * `rest`: everything else, in id order.
/// * `overtaken`: some row is at or below an ACK that is not about this stream.
///   All of `rest` is then renumbered past it together, so its order survives.
pub(crate) struct Split<M> {
    pub covered: Vec<M>,
    pub rest: Vec<M>,
    pub overtaken: bool,
}

pub(crate) fn split_acknowledged<M: MessageMetadata>(
    rows: Vec<M>,
    acked: Option<M::MessageId>,
    sent_through: Option<M::MessageId>,
) -> Split<M> {
    let about_this_stream = match (acked, sent_through) {
        (Some(a), Some(s)) => a <= s,
        (Some(_), None) => false,
        (None, _) => true,
    };
    let mut split = Split {
        covered: Vec::new(),
        rest: Vec::new(),
        overtaken: false,
    };
    for row in rows {
        let at_or_below_ack = acked.is_some_and(|a| row.message_id() <= a);
        if at_or_below_ack && about_this_stream {
            split.covered.push(row);
        } else {
            split.overtaken |= at_or_below_ack;
            split.rest.push(row);
        }
    }
    split.rest.sort_by_key(|m| m.message_id());
    split
}

#[cfg(all(test, feature = "testing"))]
mod tests {
    use super::split_acknowledged;
    use crate::testing::TestMessage;
    use crate::MessageMetadata;

    fn rows(ids: &[usize]) -> Vec<TestMessage> {
        ids.iter()
            .map(|id| TestMessage::construct_from_parts(1, 2, *id, vec![]))
            .collect()
    }

    fn ids(rows: &[TestMessage]) -> Vec<usize> {
        rows.iter().map(|m| m.message_id()).collect()
    }

    #[test]
    fn an_ack_clears_only_what_was_sent() {
        let split = split_acknowledged(rows(&[5, 3, 4, 6]), Some(4), Some(5));
        assert_eq!(ids(&split.covered), vec![3, 4]);
        assert_eq!(ids(&split.rest), vec![5, 6]);
        assert!(!split.overtaken);
    }

    #[test]
    fn a_frontier_past_what_was_sent_overtakes_instead_of_clearing() {
        let split = split_acknowledged(rows(&[7, 6, 8]), Some(9), Some(5));
        assert!(
            split.covered.is_empty(),
            "an unsent row was taken as delivered"
        );
        assert_eq!(ids(&split.rest), vec![6, 7, 8]);
        assert!(split.overtaken);
    }

    #[test]
    fn nothing_known_sent_is_never_covered() {
        let split = split_acknowledged(rows(&[1, 2]), Some(9), None);
        assert!(split.covered.is_empty());
        assert!(split.overtaken);
    }

    #[test]
    fn no_ack_covers_nothing() {
        let split = split_acknowledged(rows(&[1, 2]), None, Some(2));
        assert!(split.covered.is_empty());
        assert!(!split.overtaken);
    }
}

#[cfg(all(test, feature = "testing"))]
mod shared_store_tests {
    use crate::message_tracker::MessageTracker;
    use crate::testing::{InMemoryBackend, TestMessage};
    use std::sync::Arc;

    const PEER: usize = 2;

    /// Another instance on the same store recorded sending id 3 after this one loaded: an ACK
    /// of 3 is about this stream once this one takes that in, not another numbering's.
    #[citadel_io::tokio::test]
    async fn what_another_instance_recorded_sending_is_taken_in() {
        let store = Arc::new(InMemoryBackend::<TestMessage>::new());
        let this = MessageTracker::new(store.clone()).await.expect("this");
        let other = MessageTracker::new(store).await.expect("other");
        other.record_sending(PEER, 3).await.expect("recorded");
        assert_eq!(this.sent_through_of(&PEER), None, "precondition");
        this.refresh_sent_through().await.expect("read");
        assert_eq!(this.sent_through_of(&PEER), Some(3));
    }

    #[citadel_io::tokio::test]
    async fn what_is_about_to_leave_is_in_the_store_before_it_leaves() {
        let store = Arc::new(InMemoryBackend::<TestMessage>::new());
        MessageTracker::new(store.clone())
            .await
            .expect("first")
            .record_sending(PEER, 0)
            .await
            .expect("recorded");
        let replacement = MessageTracker::new(store).await.expect("replacement");
        assert_eq!(replacement.sent_through_of(&PEER), Some(0));
    }
}
