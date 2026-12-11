//! Moving queued rows to new ids, past a frontier that overtook them.
//!
//! A row is copied under its new id and only then removed under its old one,
//! so a crash between the two leaves the message queued twice, never not at
//! all. The copy is a new message to the receiver, which delivers both; the
//! layer above recognises its own message in the contents.

use crate::local_delivery::LocalDelivery;
use crate::{Backend, MessageMetadata, UnderlyingSessionTransport, ILM};
use num::One;
use serde::{Deserialize, Serialize};

impl<M, B, L, N> ILM<M, B, L, N>
where
    M: MessageMetadata + Clone + Send + Sync + Serialize + for<'de> Deserialize<'de> + 'static,
    B: Backend<M> + Send + Sync + 'static,
    L: LocalDelivery<M> + Send + Sync + 'static,
    N: UnderlyingSessionTransport<Message = M> + Send + Sync + 'static,
{
    /// Re-queues `rows` (in id order) for `to` under fresh ids above `floor`.
    /// Returns the first new id, or None when nothing moved.
    async fn move_rows(
        &self,
        rows: Vec<M>,
        to: M::PeerId,
        floor: Option<M::MessageId>,
    ) -> Option<M::MessageId> {
        let mut first: Option<M::MessageId> = None;
        for row in rows {
            // Given up below, before the fan-out record is waited for: a send holds that record
            // while it waits for its turn. None once another instance numbers for this store:
            // that one moves what is left.
            let Some(turn) = self.numbering.wait().await else {
                return first;
            };
            let next = self.tracker.next_id(to);
            let id = floor.map_or(next, |floor| next.max(floor + M::MessageId::one()));
            self.tracker.use_id(to, id);
            let moved = M::construct_from_parts(row.source_id(), to, id, row.contents().clone());
            if let Err(e) = self.backend.store_outbound(moved).await {
                log::error!(target: "ism", "[ILM-RENUMBER] could not queue msg_id={} again as {id} for peer {to}; it stays queued as it was: {e:?}", row.message_id());
                break;
            }
            drop(turn);
            if let Err(e) = self
                .backend
                .clear_message_outbound(row.destination_id(), row.message_id())
                .await
            {
                log::error!(target: "ism", "[ILM-RENUMBER] msg_id={} is now queued twice, as {id} too: {e:?}", row.message_id());
            }
            self.fanout_renumbered(to, row.message_id(), id).await;
            first.get_or_insert(id);
        }
        if let Err(e) = self.tracker.save_next_ids().await {
            log::error!(target: "ism", "[ILM-RENUMBER] could not save the numbers given out; the next start reads them off the queue: {e:?}");
        }
        first
    }

    /// `peer`'s frontier (`acked`) is past rows this node never sent. They are
    /// renumbered past it, in order, and any ids between the frontier and the
    /// first of them are declared vacant so the peer does not wait on them.
    pub(crate) async fn renumber_overtaken(
        &self,
        peer: M::PeerId,
        rows: Vec<M>,
        acked: M::MessageId,
    ) {
        let count = rows.len();
        let Some(first) = self.move_rows(rows, peer, Some(acked)).await else {
            return;
        };
        log::warn!(target: "ism", "[ILM-RENUMBER] peer {peer}'s frontier {acked} was past {count} unsent message(s); sending them again from msg_id={first}");
        let vacant_through = first - M::MessageId::one();
        if vacant_through > acked {
            if let Err(e) = self
                .tracker
                .record_vacated_through(peer, vacant_through)
                .await
            {
                log::error!(target: "ism", "[ILM-RENUMBER] could not record the vacant ids through {vacant_through} for peer {peer}: {e:?}");
            }
        }
    }
}
