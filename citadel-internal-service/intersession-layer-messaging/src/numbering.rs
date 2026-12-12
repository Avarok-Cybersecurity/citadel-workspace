//! Numbering an account's outgoing messages so that an end at any moment leaves nothing behind
//! that a peer would wait for.
//!
//! A peer delivers in order, so a number no message carries stops everything after it. The
//! message's own row is therefore the record that its number is taken: it is saved first, and the
//! counter after it. An end before the row leaves the number free; an end after it leaves the
//! counter behind, and the next start reads the number off the row.
//!
//! What is still left unused -- a row that could not be saved, a copy withdrawn from the queue,
//! the gaps older agents left -- is found by what the queue holds: a row stays in it until the
//! peer acknowledges it, and rows are saved in order, so beneath the lowest one and above what
//! the peer acknowledged there is nothing, saved or in flight. The peer is told so (skip.rs).

use crate::local_delivery::LocalDelivery;
use crate::message_tracker::MessageTracker;
use crate::{Backend, BackendError, MessageMetadata, UnderlyingSessionTransport, ILM};
use citadel_io::tokio::sync::{Mutex, MutexGuard};
use num::One;
use serde::{Deserialize, Serialize};
use std::sync::Arc;

/// The stored maps whose values, per peer, only ever rise. A store that keeps the larger of what
/// it holds and what it is given cannot be lowered by a write from an instance's older memory: a
/// replaced instance still stopping, a save that lands late (the agent's `ilm/rising.rs`).
pub const RISING_KEYS: [&str; 6] = [
    "next_unique_id",
    "last_acked",
    "sent_through",
    "expired_through",
    "last_received_from",
    "last_delivered",
];

/// Who numbers an account's messages. Every instance started over one store is given the same
/// `Numbering`, and the last one started is the only one that numbers: an earlier one, stopped
/// while a caller still sends through it, would give out numbers this one is giving out.
#[derive(Clone, Default)]
pub struct Numbering(Arc<Mutex<u64>>);

/// One instance's part in it.
#[derive(Clone)]
pub(crate) struct Turn {
    numbering: Numbering,
    started: u64,
}

impl Numbering {
    /// Takes over from any earlier instance, once it has finished the number it is giving out.
    /// The guard is held while the new instance reads what is stored.
    pub(crate) async fn take_over(&self) -> (Turn, MutexGuard<'_, u64>) {
        let mut latest = self.0.lock().await;
        *latest += 1;
        let turn = Turn {
            numbering: self.clone(),
            started: *latest,
        };
        (turn, latest)
    }
}

impl Turn {
    /// The right to number, one message at a time. `None` once another instance took over.
    pub(crate) async fn wait(&self) -> Option<MutexGuard<'_, u64>> {
        let latest = self.numbering.0.lock().await;
        (*latest == self.started).then_some(latest)
    }
}

impl<M, B, L, N> ILM<M, B, L, N>
where
    M: MessageMetadata + Clone + Send + Sync + Serialize + for<'de> Deserialize<'de> + 'static,
    B: Backend<M> + Send + Sync + 'static,
    L: LocalDelivery<M> + Send + Sync + 'static,
    N: UnderlyingSessionTransport<Message = M> + Send + Sync + 'static,
{
    /// `head` is the lowest row queued for `peer`: what is beneath it, down to what the peer
    /// acknowledged, is declared vacant (`MessageTracker::vacate_beneath`). Under the turn, so an
    /// instance another has taken over from never writes the record from its stale memory.
    pub(crate) async fn vacate_beneath(&self, peer: M::PeerId, head: M::MessageId) {
        // Every cycle asks; only a gap not yet recorded waits for the turn a send holds.
        if self.tracker.vacancy_beneath(peer, head).is_none() {
            return;
        }
        let Some(_turn) = self.numbering.wait().await else {
            return;
        };
        if let Err(e) = self.tracker.vacate_beneath(peer, head).await {
            log::error!(target: "ism", "[ILM-SKIP] could not record what is vacant for peer {peer}; tried again next cycle: {e:?}");
        }
    }
}

impl<M, B> MessageTracker<M, B>
where
    M: MessageMetadata,
    B: Backend<M>,
{
    /// Puts every peer's next number past each one known to be used: by a row still queued, by
    /// what is recorded as sent, acknowledged or declared vacant, or by a move (renumber.rs). Returns whether any moved.
    pub(crate) async fn number_past_what_is_stored(&self) -> Result<bool, BackendError<M>> {
        let queued = self.backend.get_pending_outbound().await?;
        let rows = queued.iter().map(|m| (m.destination_id(), m.message_id()));
        let recorded = [
            &self.last_sent,
            &self.last_acked,
            &self.sent_through,
            &self.expired_through,
        ]
        .into_iter()
        .flat_map(|map| map.iter().map(|entry| (*entry.key(), *entry.value())));
        let planned = self.planned();
        let mut moved = false;
        for (peer, used) in rows.chain(recorded).chain(planned) {
            let least = used + M::MessageId::one();
            if self
                .next_unique_id
                .get(&peer)
                .is_none_or(|next| *next < least)
            {
                self.next_unique_id.insert(peer, least);
                moved = true;
            }
        }
        Ok(moved)
    }

    /// The number the next message to `peer` carries. Seeded, not zeroed, for a peer never
    /// numbered for (`MessageMetadata::initial_message_id`).
    pub(crate) fn next_id(&self, peer: M::PeerId) -> M::MessageId {
        *self
            .next_unique_id
            .entry(peer)
            .or_insert_with(M::initial_message_id)
    }

    /// `id` is used from here on, whatever becomes of its row.
    pub(crate) fn use_id(&self, peer: M::PeerId, id: M::MessageId) {
        self.next_unique_id.insert(peer, id + M::MessageId::one());
    }

    /// Saves the counters: after the rows they count.
    pub(crate) async fn save_next_ids(&self) -> Result<(), BackendError<M>> {
        let bytes = bincode2::serialize(&self.next_unique_id)
            .map_err(|e| BackendError::StorageError(format!("serialising next_unique_id: {e}")))?;
        self.backend.store_value("next_unique_id", &bytes).await
    }

    /// `head` is the lowest row queued for `peer`. Records the numbers between it and what the
    /// peer acknowledged as vacant, so the peer is told not to wait for them.
    ///
    /// Not for a peer that has acknowledged nothing. One that delivered nothing from us starts at
    /// the lowest number it holds (`is_next_deliverable`); one with a frontier from an earlier
    /// store reports it in its Poll on connecting, which this node takes as an acknowledgement.
    pub(crate) async fn vacate_beneath(
        &self,
        peer: M::PeerId,
        head: M::MessageId,
    ) -> Result<(), BackendError<M>> {
        let Some((acked, through)) = self.vacancy_beneath(peer, head) else {
            return Ok(());
        };
        if self.record_vacated_through(peer, through).await? {
            log::warn!(target: "ism", "[ILM-SKIP] nothing is queued for peer {peer} between {acked} and {head}; telling it not to wait for what is between");
        }
        Ok(())
    }

    /// What `vacate_beneath` would record: what the peer acknowledged, and the last vacant number.
    /// None when there is no gap beneath `head`, or it is recorded already.
    pub(crate) fn vacancy_beneath(
        &self,
        peer: M::PeerId,
        head: M::MessageId,
    ) -> Option<(M::MessageId, M::MessageId)> {
        let acked = self.last_acked.get(&peer).map(|v| *v)?;
        if head <= acked + M::MessageId::one() {
            return None;
        }
        let through = head - M::MessageId::one();
        let recorded = self.expired_through.get(&peer).map(|v| *v);
        (recorded.is_none_or(|recorded| recorded < through)).then_some((acked, through))
    }
}
