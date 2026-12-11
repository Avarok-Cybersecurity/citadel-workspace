//! Moving queued rows to new ids, past a frontier that overtook them.
//!
//! One message is one message however the move ends. The whole of it is decided and stored first,
//! as ONE value: which id each row gets, and through which id the ids before them are vacant. The
//! rows move after that, and nothing is sent to the peer until they all have. A move cut short at
//! any write is finished from that value, by the next cycle or the next start: a row is under its
//! old id, under both, or under its new one, and each ends as one row at the id first chosen. So
//! none is queued twice under two ids, and none falls behind one that was said after it.

use crate::local_delivery::LocalDelivery;
use crate::message_tracker::MessageTracker;
use crate::{Backend, BackendError, MessageMetadata, UnderlyingSessionTransport, ILM};
use citadel_io::tokio::sync::{Mutex, RwLock};
use dashmap::DashMap;
use num::One;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// Where the moves that are not finished are stored.
pub(crate) const MOVING: &str = "moving";

type Stored<M> = HashMap<<M as MessageMetadata>::PeerId, Move<<M as MessageMetadata>::MessageId>>;
type Failed<M> = BackendError<M>;

/// One peer's rows, on their way to new ids.
#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct Move<I> {
    /// The old id and the new one, in order.
    ids: Vec<(I, I)>,
    /// No id from the peer's frontier through this one is ever sent.
    vacant_through: I,
}

pub(crate) struct Moves<M: MessageMetadata> {
    by_peer: DashMap<M::PeerId, Move<M::MessageId>>,
    /// Held from reading `by_peer` until it is stored: two peers' rows may move at once, and the
    /// last write has to know both.
    storing: Mutex<()>,
    /// Held to read from taking an id until its message is queued, and to write while rows are
    /// given new ids: one queued in between would keep an id below theirs and go out first.
    pub(crate) taking_ids: RwLock<()>,
}

impl<M: MessageMetadata> Default for Moves<M> {
    fn default() -> Self {
        Self {
            by_peer: DashMap::default(),
            storing: Mutex::default(),
            taking_ids: RwLock::default(),
        }
    }
}

impl<M, B> MessageTracker<M, B>
where
    M: MessageMetadata,
    B: Backend<M>,
{
    /// The moves a previous run did not finish, from the value of `MOVING`.
    pub(crate) fn adopt_moves(&mut self, stored: Option<&Vec<u8>>) -> Result<(), Failed<M>> {
        let Some(bytes) = stored else {
            return Ok(());
        };
        let moves: Stored<M> = bincode2::deserialize(bytes)
            .map_err(|e| BackendError::StorageError(format!("reading {MOVING}: {e}")))?;
        self.moves.by_peer = moves.into_iter().collect();
        Ok(())
    }

    /// Takes `count` ids in a row for `peer`, the first above `floor` and above every id used
    /// before, and returns that first one.
    pub(crate) async fn reserve_ids_above(
        &self,
        peer: M::PeerId,
        floor: M::MessageId,
        count: usize,
    ) -> Result<M::MessageId, BackendError<M>> {
        let first = {
            let mut entry = self
                .next_unique_id
                .entry(peer)
                .or_insert_with(M::initial_message_id);
            let first = (*entry).max(floor + M::MessageId::one());
            *entry = (0..count).fold(first, |next, _| next + M::MessageId::one());
            first
        };
        self.store_next_ids().await?;
        Ok(first)
    }

    pub(crate) async fn store_next_ids(&self) -> Result<(), BackendError<M>> {
        let bytes = bincode2::serialize(&self.next_unique_id)
            .map_err(|e| BackendError::StorageError(format!("serialising next_unique_id: {e}")))?;
        self.backend.store_value("next_unique_id", &bytes).await
    }

    pub(crate) fn is_moving(&self, peer: &M::PeerId) -> bool {
        self.moves.by_peer.contains_key(peer)
    }

    async fn store_moves(&self) -> Result<(), Failed<M>> {
        let _alone = self.moves.storing.lock().await;
        let bytes = bincode2::serialize(&self.moves.by_peer)
            .map_err(|e| BackendError::StorageError(format!("serialising {MOVING}: {e}")))?;
        self.backend.store_value(MOVING, &bytes).await
    }

    /// Decides the new ids of the rows `olds` (in order) for `peer`, above `floor`, and stores
    /// them: from here on the rows move, whatever happens to this run.
    async fn begin_move(
        &self,
        peer: M::PeerId,
        olds: &[M::MessageId],
        floor: M::MessageId,
    ) -> Result<(), Failed<M>> {
        let first = self.reserve_ids_above(peer, floor, olds.len()).await?;
        let mut ids = Vec::with_capacity(olds.len());
        let mut new = first;
        for old in olds {
            ids.push((*old, new));
            new = new + M::MessageId::one();
        }
        let vacant_through = first - M::MessageId::one();
        let decided = Move {
            ids,
            vacant_through,
        };
        let _none = self.moves.by_peer.insert(peer, decided);
        let stored = self.store_moves().await;
        if stored.is_err() {
            // Not begun: the rows are where they were, and the next cycle decides again.
            let _decided = self.moves.by_peer.remove(&peer);
        }
        stored
    }
}

impl<M, B, L, N> ILM<M, B, L, N>
where
    M: MessageMetadata + Clone + Send + Sync + Serialize + for<'de> Deserialize<'de> + 'static,
    B: Backend<M> + Send + Sync + 'static,
    L: LocalDelivery<M> + Send + Sync + 'static,
    N: UnderlyingSessionTransport<Message = M> + Send + Sync + 'static,
{
    /// Moves `rows` (in id order), all that is queued for `peer`, to new ids above `floor`, and
    /// has the peer told that the ids before them are vacant.
    pub(crate) async fn renumber(
        &self,
        peer: M::PeerId,
        rows: &[M],
        floor: M::MessageId,
    ) -> Result<(), Failed<M>> {
        let olds: Vec<_> = rows.iter().map(|row| row.message_id()).collect();
        self.tracker.begin_move(peer, &olds, floor).await?;
        self.finish_move(peer).await
    }

    /// Finishes what a move of `peer`'s rows left undone, if anything.
    pub(crate) async fn finish_move(&self, peer: M::PeerId) -> Result<(), Failed<M>> {
        let Some(decided) = self.tracker.moves.by_peer.get(&peer).map(|m| m.clone()) else {
            return Ok(());
        };
        let queued = self.backend.get_pending_outbound().await?;
        let rows: HashMap<M::MessageId, M> = queued
            .into_iter()
            .filter(|row| row.destination_id() == peer)
            .map(|row| (row.message_id(), row))
            .collect();
        for (old, new) in &decided.ids {
            let Some(row) = rows.get(old) else {
                continue;
            };
            if !rows.contains_key(new) {
                let contents = row.contents().clone();
                let moved = M::construct_from_parts(row.source_id(), peer, *new, contents);
                self.backend.store_outbound(moved).await?;
            }
            // Before the old row goes: with it gone, nothing says any more that this is to do.
            self.fanout_renumbered(peer, *old, *new).await;
            self.backend.clear_message_outbound(peer, *old).await?;
        }
        self.tracker
            .record_vacated_through(peer, decided.vacant_through)
            .await?;
        let _done = self.tracker.moves.by_peer.remove(&peer);
        let stored = self.tracker.store_moves().await;
        if stored.is_err() {
            let _back = self.tracker.moves.by_peer.insert(peer, decided);
        }
        stored
    }

    /// Before anything is sent: what the previous run had begun.
    pub(crate) async fn finish_moves(&self) -> Result<(), Failed<M>> {
        let peers: Vec<_> = self
            .tracker
            .moves
            .by_peer
            .iter()
            .map(|m| *m.key())
            .collect();
        for peer in peers {
            self.finish_move(peer).await?;
        }
        Ok(())
    }

    /// `peer`'s frontier (`acked`) is past rows this node never sent. All but those it has
    /// (`covered`) are renumbered past it, in order, and any ids between the frontier and the
    /// first of them are declared vacant so the peer does not wait on them.
    pub(crate) async fn renumber_overtaken(
        &self,
        peer: M::PeerId,
        covered: &[M::MessageId],
        acked: M::MessageId,
    ) {
        match self.move_all_but(peer, covered, acked).await {
            Ok(count) => {
                log::warn!(target: "ism", "[ILM-RENUMBER] peer {peer}'s frontier {acked} was past unsent messages; {count} go out under new ids")
            }
            Err(e) => {
                log::error!(target: "ism", "[ILM-RENUMBER] could not move the messages for peer {peer} past {acked}; the next cycle goes on with it: {e:?}")
            }
        }
    }

    /// All that is queued for `peer` now, but the rows `covered`, which it has.
    async fn move_all_but(
        &self,
        peer: M::PeerId,
        covered: &[M::MessageId],
        acked: M::MessageId,
    ) -> Result<usize, Failed<M>> {
        let nobody_queues = self.tracker.moves.taking_ids.write().await;
        let queued = self.backend.get_pending_outbound().await?;
        let mut olds: Vec<_> = queued
            .iter()
            .filter(|row| row.destination_id() == peer)
            .map(|row| row.message_id())
            .filter(|id| !covered.contains(id))
            .collect();
        olds.sort();
        self.tracker.begin_move(peer, &olds, acked).await?;
        drop(nobody_queues);
        self.finish_move(peer).await?;
        Ok(olds.len())
    }
}
