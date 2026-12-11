//! The stored plan of a move (renumber.rs): which id each row gets, decided and stored in one
//! write before the first row moves.

use crate::message_tracker::MessageTracker;
use crate::{Backend, BackendError, MessageMetadata};
use citadel_io::tokio::sync::{Mutex, MutexGuard};
use dashmap::DashMap;
use num::One;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// Where the moves that are not finished are stored. Not a counter: kept out of `RISING_KEYS`.
pub(crate) const MOVING: &str = "moving";

type Stored<M> = HashMap<<M as MessageMetadata>::PeerId, Move<<M as MessageMetadata>::MessageId>>;
type Failed<M> = BackendError<M>;
pub(crate) type Renumbered<M> = Vec<(
    <M as MessageMetadata>::MessageId,
    <M as MessageMetadata>::MessageId,
)>;

/// One peer's rows, on their way to new ids.
#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct Move<I> {
    /// The old id and the new one, in order.
    pub(crate) ids: Vec<(I, I)>,
    /// No id from the peer's frontier through this one is ever sent.
    pub(crate) vacant_through: I,
}

pub(crate) struct Moves<M: MessageMetadata> {
    pub(crate) by_peer: DashMap<M::PeerId, Move<M::MessageId>>,
    /// Held from reading `by_peer` until it is stored: the last write has to know every peer's.
    storing: Mutex<()>,
}

impl<M: MessageMetadata> Default for Moves<M> {
    fn default() -> Self {
        Self {
            by_peer: DashMap::default(),
            storing: Mutex::default(),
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
        let Some(bytes) = stored.filter(|bytes| !bytes.is_empty()) else {
            return Ok(());
        };
        let moves: Stored<M> = bincode2::deserialize(bytes)
            .map_err(|e| BackendError::StorageError(format!("reading {MOVING}: {e}")))?;
        self.moves.by_peer = moves.into_iter().collect();
        Ok(())
    }

    /// Every id a move that is not finished gives a row: used, whether or not the row is there.
    pub(crate) fn planned(&self) -> Vec<(M::PeerId, M::MessageId)> {
        self.moves
            .by_peer
            .iter()
            .flat_map(|m| {
                let peer = *m.key();
                m.ids
                    .iter()
                    .map(move |(_, new)| (peer, *new))
                    .collect::<Vec<_>>()
            })
            .collect()
    }

    pub(crate) fn is_moving(&self, peer: &M::PeerId) -> bool {
        self.moves.by_peer.contains_key(peer)
    }

    pub(crate) async fn store_moves(&self) -> Result<(), Failed<M>> {
        let _alone = self.moves.storing.lock().await;
        let bytes = bincode2::serialize(&self.moves.by_peer)
            .map_err(|e| BackendError::StorageError(format!("serialising {MOVING}: {e}")))?;
        self.backend.store_value(MOVING, &bytes).await
    }

    /// Decides the new ids of the rows `olds` (in order) for `peer`, above `floor` and every id
    /// used before, and stores them: from here on the rows move, whatever happens to this run.
    /// The ids through `vacant`, or else all beneath the first new one, are declared vacant.
    pub(crate) async fn begin_move(
        &self,
        _turn: &MutexGuard<'_, u64>,
        peer: M::PeerId,
        olds: &[M::MessageId],
        floor: M::MessageId,
        vacant: Option<M::MessageId>,
    ) -> Result<(), Failed<M>> {
        let mut new = self.next_id(peer).max(floor + M::MessageId::one());
        let vacant_through = vacant.unwrap_or(new - M::MessageId::one());
        let mut ids = Vec::with_capacity(olds.len());
        for old in olds {
            ids.push((*old, new));
            new = new + M::MessageId::one();
        }
        let last = ids.last().map(|(_, last)| *last);
        let decided = Move {
            ids,
            vacant_through,
        };
        let _none = self.moves.by_peer.insert(peer, decided);
        if let Err(e) = self.store_moves().await {
            // Not begun: the rows are where they were, and the next cycle decides again.
            let _decided = self.moves.by_peer.remove(&peer);
            return Err(e);
        }
        if let Some(last) = last {
            self.use_id(peer, last);
        }
        // After the plan, which the next start counts if this is lost.
        self.save_next_ids().await
    }
}
