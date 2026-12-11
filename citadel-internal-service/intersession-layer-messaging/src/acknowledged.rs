//! What an acknowledgement from a device means to the layer above, then letting the rows go.
//!
//! The ACK is the only evidence that a copy reached that device's application, and the row is the
//! only record of which copy it was. So the account-level record is updated, and any delivery it
//! completes reported, before the rows leave: a report or a save that failed leaves them at or
//! below the acknowledged frontier, where the next outbound cycle finds them covered and does this
//! again (`AckReport`). A row no record holds was sent to that device directly (`send_to`) and is
//! reported as delivered to the device's account.

use crate::local_delivery::LocalDelivery;
use crate::{Backend, MessageMetadata, UnderlyingSessionTransport, ILM};
use serde::{Deserialize, Serialize};

impl<M, B, L, N> ILM<M, B, L, N>
where
    M: MessageMetadata + Clone + Send + Sync + Serialize + for<'de> Deserialize<'de> + 'static,
    B: Backend<M> + Send + Sync + 'static,
    L: LocalDelivery<M> + Send + Sync + 'static,
    N: UnderlyingSessionTransport<Message = M> + Send + Sync + 'static,
{
    pub(crate) async fn report_acknowledged(&self, peer: M::PeerId, rows: Vec<M>) {
        if rows.is_empty() {
            return;
        }
        let ids: Vec<M::MessageId> = rows.iter().map(|m| m.message_id()).collect();
        let Some(unrecorded) = self.fanout_acknowledged(peer, &ids).await else {
            return;
        };
        let direct: Vec<M> = rows
            .into_iter()
            .filter(|m| unrecorded.contains(&m.message_id()))
            .collect();
        let account = M::account_of(&peer);
        if !direct.is_empty() {
            if let Err(e) = self.on_acknowledged.delivered(account, &direct).await {
                log::error!(target: "ism", "[ILM-ACKED] could not report {} message(s) delivered to {peer}; kept, reported again next cycle: {e}", direct.len());
                return;
            }
        }
        // One operation, not one per id: a cumulative ACK retires a whole window.
        if let Err(e) = self.backend.clear_messages_outbound(peer, &ids).await {
            log::error!(target: "ism", "Failed to clear ACKed messages {ids:?}: {e:?}");
        }
    }
}
