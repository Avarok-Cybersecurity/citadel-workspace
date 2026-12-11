//! Moving queued rows to new ids, past a frontier that overtook them.
//!
//! One message is one message however the move ends. The whole of it is decided and stored first,
//! as ONE value: which id each row gets, and through which id the ids before them are vacant. The
//! rows move after that, under the numbering turn, and nothing is sent to the peer until they all
//! have. A move cut short at any write is finished from that value, by the next cycle or the next
//! start: a row is under its old id, under both, or under its new one, and each ends as one row at
//! the id first chosen. So none is queued twice under two ids, and none falls behind one that was
//! said after it. The counters are saved after the value, which counts as the rows it names
//! (`planned`, read by `number_past_what_is_stored`).

use crate::local_delivery::LocalDelivery;
use crate::move_plan::Renumbered;
use crate::{Backend, BackendError, MessageMetadata, UnderlyingSessionTransport, ILM};
use citadel_io::tokio::sync::MutexGuard;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

type Failed<M> = BackendError<M>;

impl<M, B, L, N> ILM<M, B, L, N>
where
    M: MessageMetadata + Clone + Send + Sync + Serialize + for<'de> Deserialize<'de> + 'static,
    B: Backend<M> + Send + Sync + 'static,
    L: LocalDelivery<M> + Send + Sync + 'static,
    N: UnderlyingSessionTransport<Message = M> + Send + Sync + 'static,
{
    /// Moves `rows` (in id order), all that is queued for `peer`, to new ids above `floor`, and
    /// has the peer told that the ids before them are vacant. Returns each row's old and new id.
    pub(crate) async fn renumber(
        &self,
        turn: &MutexGuard<'_, u64>,
        peer: M::PeerId,
        rows: &[M],
        floor: M::MessageId,
    ) -> Result<Renumbered<M>, Failed<M>> {
        let olds: Vec<_> = rows.iter().map(|row| row.message_id()).collect();
        self.tracker
            .begin_move(turn, peer, &olds, floor, None)
            .await?;
        self.finish_move(turn, peer).await
    }

    /// Finishes what a move of `peer`'s rows left undone, if anything. Returns each row's old and
    /// new id, for the fan-out record, which is moved once the turn is let go (fanout_ilm.rs): a
    /// stop before that leaves it under the old ids, and the new ids' acknowledgements are
    /// reported as direct deliveries of the same contents (acknowledged.rs).
    ///
    /// A new id may be held by another message: one queued by the other agent of this computer
    /// and put back beside a record that carried the plan (handover/unsent.rs). The rows not yet
    /// moved are then decided again, above all that is queued, under the same vacancy.
    pub(crate) async fn finish_move(
        &self,
        turn: &MutexGuard<'_, u64>,
        peer: M::PeerId,
    ) -> Result<Renumbered<M>, Failed<M>> {
        let mut moved = Vec::new();
        // Twice at most: the second plan is above everything queued.
        for _ in 0..2 {
            let Some(decided) = self.tracker.moves.by_peer.get(&peer).map(|m| m.clone()) else {
                return Ok(moved);
            };
            let queued = self.backend.get_pending_outbound().await?;
            let rows: HashMap<M::MessageId, M> = queued
                .into_iter()
                .filter(|row| row.destination_id() == peer)
                .map(|row| (row.message_id(), row))
                .collect();
            let mut taken = None;
            for (at, (old, new)) in decided.ids.iter().enumerate() {
                let Some(row) = rows.get(old) else {
                    continue;
                };
                let copy =
                    M::construct_from_parts(row.source_id(), peer, *new, row.contents().clone());
                match rows.get(new) {
                    None => self.backend.store_outbound(copy).await?,
                    Some(there) if same(there, &copy) => {}
                    Some(_other) => {
                        taken = Some(at);
                        break;
                    }
                }
                self.backend.clear_message_outbound(peer, *old).await?;
                moved.push((*old, *new));
            }
            if let Some(at) = taken {
                let rest: Vec<_> = decided.ids[at..].iter().map(|(old, _)| *old).collect();
                let rest: Vec<_> = rest
                    .into_iter()
                    .filter(|old| rows.contains_key(old))
                    .collect();
                let floor = rows.keys().copied().max().unwrap_or(decided.vacant_through);
                let vacant = Some(decided.vacant_through);
                log::warn!(target: "ism", "[ILM-RENUMBER] an id planned for peer {peer} holds another message; {} go above it", rest.len());
                self.tracker
                    .begin_move(turn, peer, &rest, floor, vacant)
                    .await?;
                continue;
            }
            self.tracker
                .record_vacated_through(peer, decided.vacant_through)
                .await?;
            let _done = self.tracker.moves.by_peer.remove(&peer);
            if let Err(e) = self.tracker.store_moves().await {
                let _back = self.tracker.moves.by_peer.insert(peer, decided);
                return Err(e);
            }
            return Ok(moved);
        }
        Err(BackendError::StorageError(format!(
            "the messages for peer {peer} could not be given ids of their own"
        )))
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
        if peers.is_empty() {
            return Ok(());
        }
        // None once another instance numbers for this store: that one finishes them.
        let Some(turn) = self.numbering.wait().await else {
            return Ok(());
        };
        let mut moved = Vec::new();
        for peer in peers {
            moved.push((peer, self.finish_move(&turn, peer).await?));
        }
        drop(turn);
        self.fanout_moved(moved).await;
        Ok(())
    }

    /// The outbound cycle found `peer`'s rows in the middle of a move: nothing of them goes out
    /// until it is finished.
    pub(crate) async fn go_on_moving(&self, peer: M::PeerId) -> Result<(), Failed<M>> {
        let Some(turn) = self.numbering.wait().await else {
            return Ok(());
        };
        let moved = self.finish_move(&turn, peer).await?;
        drop(turn);
        self.fanout_moved(vec![(peer, moved)]).await;
        Ok(())
    }

    pub(crate) async fn fanout_moved(&self, moved: Vec<(M::PeerId, Renumbered<M>)>) {
        for (peer, ids) in moved {
            for (old, new) in ids {
                self.fanout_renumbered(peer, old, new).await;
            }
        }
    }

    /// `peer`'s frontier (`acked`) is past rows this node never sent. All that is queued for it
    /// but those it has (`covered`) are renumbered past it, in order, and any ids between the
    /// frontier and the first of them are declared vacant so the peer does not wait on them.
    pub(crate) async fn renumber_overtaken(
        &self,
        peer: M::PeerId,
        covered: &[M::MessageId],
        acked: M::MessageId,
    ) {
        // None once another instance numbers for this store: that one moves them.
        let Some(turn) = self.numbering.wait().await else {
            return;
        };
        // Read under the turn: a row queued after the cycle read the queue is moved too, or it
        // would keep an id below theirs and go out first.
        let moved = match self.move_all_but(&turn, peer, covered, acked).await {
            Ok(moved) => moved,
            Err(e) => {
                log::error!(target: "ism", "[ILM-RENUMBER] could not move the messages for peer {peer} past {acked}; the next cycle goes on with it: {e:?}");
                return;
            }
        };
        drop(turn);
        log::warn!(target: "ism", "[ILM-RENUMBER] peer {peer}'s frontier {acked} was past unsent messages; {} go out under new ids", moved.len());
        self.fanout_moved(vec![(peer, moved)]).await;
    }

    async fn move_all_but(
        &self,
        turn: &MutexGuard<'_, u64>,
        peer: M::PeerId,
        covered: &[M::MessageId],
        acked: M::MessageId,
    ) -> Result<Renumbered<M>, Failed<M>> {
        let queued = self.backend.get_pending_outbound().await?;
        let mut rows: Vec<M> = queued
            .into_iter()
            .filter(|row| row.destination_id() == peer && !covered.contains(&row.message_id()))
            .collect();
        rows.sort_by_key(|row| row.message_id());
        self.renumber(turn, peer, &rows, acked).await
    }
}

/// Whether the row `there` is `copy`: its sender and contents, rebuilt as a copy is, are the
/// same bytes. Rebuilt, so a field the store adds or drops does not tell them apart. One that
/// cannot be encoded counts as another message: moved above it, it is sent twice at worst.
fn same<M: MessageMetadata + Serialize>(there: &M, copy: &M) -> bool {
    let rebuilt = M::construct_from_parts(
        there.source_id(),
        copy.destination_id(),
        copy.message_id(),
        there.contents().clone(),
    );
    match (bincode2::serialize(&rebuilt), bincode2::serialize(copy)) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    }
}
