//! Telling a peer that ids it is waiting for will never carry a message.
//!
//! Delivery is strictly ordered, so a receiver waits on every id below the one
//! it holds. Ids can be vacated: unsent rows renumbered past a frontier leave
//! the ids between it and the first of them unused (renumber.rs), and an older
//! build expired rows with an outbound TTL. No message is dropped by this; it
//! closes the gap. The sender says so on a Poll
//! (`FrameExtensions::AdvertiseAndSkip`); the receiver moves its delivery
//! frontier past the vacant ids and acknowledges the new frontier, which is how
//! the sender learns the notice arrived.
//!
//! On the wire the notice rides where legacy peers do not look (the connector
//! appends it to the capability trailer, which they read only the start of),
//! so a legacy peer sees an ordinary Poll and keeps its own gap handling.

use crate::frame::{FrameExtensions, OutboundFrame};
use crate::local_delivery::LocalDelivery;
use crate::{Backend, MessageMetadata, NetworkError, Payload, UnderlyingSessionTransport, ILM};
use serde::{Deserialize, Serialize};

impl<M, B, L, N> ILM<M, B, L, N>
where
    M: MessageMetadata + Clone + Send + Sync + Serialize + for<'de> Deserialize<'de> + 'static,
    B: Backend<M> + Send + Sync + 'static,
    L: LocalDelivery<M> + Send + Sync + 'static,
    N: UnderlyingSessionTransport<Message = M> + Send + Sync + 'static,
{
    /// A Poll to `peer`: our DELIVERY frontier for its messages, and any
    /// expiry it has not yet acknowledged.
    ///
    /// The frontier, not the highest id that arrived. The receiver of a Poll
    /// treats this value as an implicit cumulative ACK; an id that arrived but
    /// is held behind a gap is not delivered, and acknowledging it would let
    /// the sender drop the missing id beneath it -- which strict ordering would
    /// then wait on for ever.
    pub(crate) async fn send_poll(
        &self,
        peer: M::PeerId,
    ) -> Result<(), NetworkError<OutboundFrame<M>>> {
        let last_delivered = self.tracker.last_delivered.get(&peer).map(|v| *v);
        let extensions = match self.tracker.outstanding_skip(&peer) {
            Some(expired_through) => FrameExtensions::AdvertiseAndSkip {
                capabilities: self.negotiation.local(),
                expired_through,
            },
            None => self.negotiation.control_extensions(),
        };
        log::info!(target: "ism", "[RESYNC] Sending Poll to peer {peer:?} with last_received_from_peer={last_delivered:?}, extensions={extensions:?}");
        self.send_message_internal(OutboundFrame {
            payload: Payload::Poll {
                from_id: self.network.local_id(),
                to_id: peer,
                last_received_from_peer: last_delivered,
            },
            extensions,
        })
        .await
    }

    /// `peer` will send nothing for us at or below `through` (vacated, or an
    /// older build's expiry): drop
    /// what we hold of it, move the frontier past it, and acknowledge.
    pub(crate) async fn apply_peer_skip(&self, peer: M::PeerId, through: M::MessageId) {
        let held: Vec<M::MessageId> = match self.backend.get_pending_inbound().await {
            Ok(pending) => pending
                .iter()
                .filter(|m| m.source_id() == peer && m.message_id() <= through)
                .map(|m| m.message_id())
                .collect(),
            Err(e) => {
                // Not applied, and not acknowledged, so the sender repeats it.
                log::error!(target: "ism", "[ILM-SKIP] could not read the inbound queue to apply peer {peer}'s expiry through {through}: {e:?}");
                return;
            }
        };
        match self.tracker.commit_frontier(peer, through, &held).await {
            Ok(advanced) => {
                self.tracker.forget_receipts(peer, &held);
                if advanced {
                    log::warn!(target: "ism", "[ILM-SKIP] peer {peer} vacated everything through msg_id={through}; moved past it, dropping {} held", held.len());
                }
            }
            Err(e) => {
                log::error!(target: "ism", "[ILM-SKIP] could not record peer {peer}'s expiry through {through}: {e:?}");
                return;
            }
        }
        // Always, even when the frontier was already past it: the ACK is how
        // the sender learns the notice arrived, and a repeat means it did not.
        if let Err(e) = self.send_ack(peer, through).await {
            log::error!(target: "ism", "[ILM-SKIP] FAILED to acknowledge peer {peer}'s expiry through {through}: {e:?}");
        }
        if self.poll_inbound_tx.send(()).is_err() {
            log::warn!(target: "ism", "Failed to send poll signal for inbound messages");
        }
    }
}
