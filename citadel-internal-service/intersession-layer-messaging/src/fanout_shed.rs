//! Letting go of queued messages that are worth nothing late, which an older build queued
//! reliably (typing, presence, receipts, the readiness probe) and which held a contact's stream at
//! its cap until every one was delivered.
//!
//! A stream is strictly ordered: the peer delivers id n only after n-1, so a row taken out of the
//! middle leaves a number nothing will carry. That needs nothing new: every outbound cycle tells
//! the peer that the numbers between what it acknowledged and the lowest row still queued are
//! vacant (`vacate_beneath`, skip.rs), so as each kept row is acknowledged the gap after it is
//! closed in turn. A peer that acknowledged some numbers already has them cleared here and its
//! frontier only moves forward; a dropped row it had already taken costs nothing. Kept rows keep
//! their numbers, so none is ever sent twice under two.

use crate::local_delivery::LocalDelivery;
use crate::{Backend, BackendError, MessageMetadata, UnderlyingSessionTransport, ILM};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

impl<M, B, L, N> ILM<M, B, L, N>
where
    M: MessageMetadata + Clone + Send + Sync + Serialize + for<'de> Deserialize<'de> + 'static,
    B: Backend<M> + Send + Sync + 'static,
    L: LocalDelivery<M> + Send + Sync + 'static,
    N: UnderlyingSessionTransport<Message = M> + Send + Sync + 'static,
{
    /// Drops every queued outbound message whose contents `worthless_late` picks, from the queue
    /// and the fan-out record. Returns how many went from each stream. Running it again finds
    /// nothing to drop.
    pub async fn shed_queued(
        &self,
        worthless_late: impl Fn(&M::Contents) -> bool,
    ) -> Result<BTreeMap<M::PeerId, usize>, BackendError<M>> {
        // The record first, under its own lock and never under the numbering turn, which a send
        // takes while holding the record.
        {
            let mut guard = self.book().await?;
            let mut next = guard.clone().unwrap_or_default();
            let before = next.records.len();
            next.records
                .retain(|r| !worthless_late(r.message.contents()));
            if next.records.len() != before {
                self.save(&mut guard, next).await?;
            }
        }
        let Some(turn) = self.numbering.wait().await else {
            return Ok(BTreeMap::new());
        };
        let queued = self.backend.get_pending_outbound().await?;
        let mut shed: BTreeMap<M::PeerId, usize> = BTreeMap::new();
        for row in queued.iter().filter(|r| worthless_late(r.contents())) {
            self.backend
                .clear_message_outbound(row.destination_id(), row.message_id())
                .await?;
            *shed.entry(row.destination_id()).or_default() += 1;
        }
        drop(turn);
        Ok(shed)
    }
}
