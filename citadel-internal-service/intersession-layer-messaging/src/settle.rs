//! Starting on a store that is behind what was said and heard under this address.
//!
//! An account's queues and tracker move between the agents of one computer, and the one that goes
//! on may have to do so from a copy: the other died, and what it did after the last copy is in no
//! store this node can read. Going on as if the copy were current loses messages both ways.
//!
//! * SENDING, the next id is one the other had used. The peer has it behind its frontier, takes
//!   the new message for a duplicate, acknowledges it and shows nobody. So what is queued, and
//!   all that follows, is numbered anew from the clock, past anything the other can have reached,
//!   and the peer is told the ids between are vacant (skip.rs).
//! * RECEIVING, the peer has retired ids this node still waits for: the other acknowledged them.
//!   Its next message would be held behind that gap for ever. So the frontier is in doubt until
//!   something of that peer is delivered, and moves up to a message that comes AGAIN while
//!   nothing lower waits. A sender repeats only its lowest unacknowledged message, or everything
//!   from it up, in order: below one it repeats there is nothing more to come. One that came once
//!   proves nothing, as the one before it may have died with a connection.
//!
//! Neither asks anything new of the peer. What the store held undelivered is dropped: nothing
//! undelivered was ever acknowledged, so it comes again if the other did not deliver it.

use crate::local_delivery::LocalDelivery;
use crate::message_tracker::MessageTracker;
use crate::{Backend, BackendError, MessageMetadata, UnderlyingSessionTransport, ILM};
use citadel_io::tokio::sync::MutexGuard;
use itertools::Itertools;
use num::One;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::Ordering;

/// The value to store, with any bytes, where this node's store may be behind. Read at the next
/// start, and emptied once that has settled it.
pub const STORE_IS_BEHIND: &str = "store_is_behind";
/// Peers whose delivery frontier may be behind what they retired.
pub(crate) const IN_DOUBT: &str = "in_doubt";
/// Stored, with any bytes, once a store was settled: a peer it does not know may know this node.
pub(crate) const SETTLED: &str = "settled";

fn encode<M: MessageMetadata, T: Serialize>(
    what: &str,
    value: &T,
) -> Result<Vec<u8>, BackendError<M>> {
    bincode2::serialize(value)
        .map_err(|e| BackendError::StorageError(format!("serialising {what}: {e}")))
}

impl<M, B> MessageTracker<M, B>
where
    M: MessageMetadata,
    B: Backend<M>,
{
    /// `values` are those of `STORE_IS_BEHIND`, `IN_DOUBT` and `SETTLED`.
    pub(crate) fn adopt_settling(
        &mut self,
        values: &[Option<Vec<u8>>],
    ) -> Result<(), BackendError<M>> {
        let set = |at: usize| {
            values
                .get(at)
                .and_then(|v| v.as_ref())
                .filter(|v| !v.is_empty())
        };
        self.behind = set(0).is_some();
        if let Some(bytes) = set(1) {
            self.in_doubt = bincode2::deserialize(bytes)
                .map_err(|e| BackendError::StorageError(format!("reading {IN_DOUBT}: {e}")))?;
        }
        self.settled.store(set(2).is_some(), Ordering::Relaxed);
        Ok(())
    }

    /// No longer in doubt about `peer`: the value to store with the delivery that settled it.
    pub(crate) fn certain(
        &self,
        peer: &M::PeerId,
    ) -> Result<Option<(&'static str, Vec<u8>)>, BackendError<M>> {
        if !self.in_doubt.contains_key(peer) {
            return Ok(None);
        }
        let others: HashMap<M::PeerId, ()> = self
            .in_doubt
            .iter()
            .map(|entry| (*entry.key(), ()))
            .filter(|(other, _)| other != peer)
            .collect();
        Ok(Some((IN_DOUBT, encode::<M, _>(IN_DOUBT, &others)?)))
    }

    /// Every peer this store has a word about is in doubt from here on, and forgotten is what had
    /// arrived and was not delivered.
    async fn doubt_everyone(&self) -> Result<(), BackendError<M>> {
        let waiting = self.backend.get_pending_inbound().await?;
        let waiting = waiting
            .iter()
            .map(|m| (m.source_id(), m.message_id()))
            .into_group_map();
        for (peer, ids) in &waiting {
            self.backend.commit_inbound(*peer, ids, &[]).await?;
            self.in_doubt.insert(*peer, ());
        }
        for known in [
            &self.last_delivered,
            &self.last_received_from,
            &self.last_acked,
            &self.next_unique_id,
        ] {
            for entry in known.iter() {
                self.in_doubt.insert(*entry.key(), ());
            }
        }
        self.received_messages.clear();
        let values = [
            (IN_DOUBT, encode::<M, _>(IN_DOUBT, &self.in_doubt)?),
            (
                "received_messages",
                encode::<M, _>("received_messages", &self.received_messages)?,
            ),
        ];
        self.backend.store_values_batched(&values).await
    }
}

impl<M, B, L, N> ILM<M, B, L, N>
where
    M: MessageMetadata + Clone + Send + Sync + Serialize + for<'de> Deserialize<'de> + 'static,
    B: Backend<M> + Send + Sync + 'static,
    L: LocalDelivery<M> + Send + Sync + 'static,
    N: UnderlyingSessionTransport<Message = M> + Send + Sync + 'static,
{
    /// Before anything is sent or heard. A failure leaves the store marked: the next start
    /// settles it again, and a message numbered anew twice is one message (renumber.rs).
    pub(crate) async fn settle(&self) -> Result<(), BackendError<M>> {
        if !self.tracker.behind {
            return Ok(());
        }
        // None once another instance numbers for this store: that one settles it.
        let Some(turn) = self.numbering.wait().await else {
            return Ok(());
        };
        self.tracker.doubt_everyone().await?;
        let queued = self.backend.get_pending_outbound().await?;
        let mut rows = queued
            .into_iter()
            .map(|m| (m.destination_id(), m))
            .into_group_map();
        for entry in self.tracker.next_unique_id.iter() {
            rows.entry(*entry.key()).or_default();
        }
        let mut moved = Vec::new();
        for (peer, mut rows) in rows {
            rows.sort_by_key(|m| m.message_id());
            moved.push((peer, self.number_anew(&turn, peer, rows).await?));
        }
        log::warn!(target: "ism", "[ILM-SETTLE] {}: this store was behind; numbered anew toward every peer", self.network.local_id());
        self.tracker.settled.store(true, Ordering::Relaxed);
        self.backend.store_value(SETTLED, &[1]).await?;
        // Last: until then the next start does all of this again.
        self.backend.store_value(STORE_IS_BEHIND, &[]).await?;
        // After the turn, as in renumber.rs.
        drop(turn);
        for (peer, moved) in moved {
            for (old, new) in moved {
                self.fanout_renumbered(peer, old, new).await;
            }
        }
        Ok(())
    }

    /// Returns each row's old and new id.
    async fn number_anew(
        &self,
        turn: &MutexGuard<'_, u64>,
        peer: M::PeerId,
        rows: Vec<M>,
    ) -> Result<Vec<(M::MessageId, M::MessageId)>, BackendError<M>> {
        let vacant = self.tracker.begin_anew(peer).await?;
        let count = rows.len();
        let moved = self.move_rows(turn, rows, peer, Some(vacant)).await;
        // Counted in the store: telling the peer an id is vacant that a message still has would
        // lose that message.
        let left = self.backend.get_pending_outbound().await?;
        let left = left
            .iter()
            .filter(|m| m.destination_id() == peer && m.message_id() <= vacant)
            .count();
        if left > 0 {
            return Err(BackendError::StorageError(format!(
                "{left} of {count} messages queued for {peer} could not be numbered anew"
            )));
        }
        self.tracker.record_vacated_through(peer, vacant).await?;
        Ok(moved)
    }

    /// `id` is the first numbered for `peer` by this store. One that was ever settled may not know
    /// of a peer that knows this node, so that peer is told not to wait for anything beneath it.
    pub(crate) async fn vacate_for_an_unknown_peer(&self, peer: M::PeerId, id: M::MessageId) {
        if id == M::MessageId::default() || !self.tracker.settled.load(Ordering::Relaxed) {
            return;
        }
        if let Err(e) = self
            .tracker
            .record_vacated_through(peer, id - M::MessageId::one())
            .await
        {
            log::error!(target: "ism", "[ILM-SETTLE] could not tell {peer} not to wait beneath msg_id={id}: {e:?}");
        }
    }

    /// `id` came again and is not delivered. If `peer` is in doubt and nothing lower waits, it is
    /// the first that peer still has to say, and the frontier moves up to it.
    pub(crate) async fn resume_at(&self, peer: M::PeerId, id: M::MessageId) {
        if !self.tracker.in_doubt.contains_key(&peer) {
            return;
        }
        let waiting = match self.backend.get_pending_inbound().await {
            Ok(waiting) => waiting,
            Err(e) => {
                log::error!(target: "ism", "[ILM-SETTLE] could not read the inbound queue to resume {peer} at {id}; it will come again: {e:?}");
                return;
            }
        };
        let lowest = waiting
            .iter()
            .filter(|m| m.source_id() == peer)
            .map(|m| m.message_id())
            .min();
        if lowest != Some(id) {
            return;
        }
        match self
            .tracker
            .commit_frontier(peer, id - M::MessageId::one(), &[])
            .await
        {
            Ok(_) => {
                log::warn!(target: "ism", "[ILM-SETTLE] {peer} goes on at msg_id={id}: what came before it was acknowledged by another holder of this account")
            }
            Err(e) => {
                log::error!(target: "ism", "[ILM-SETTLE] could not move the frontier of {peer} up to {id}; it will come again: {e:?}")
            }
        }
    }
}
