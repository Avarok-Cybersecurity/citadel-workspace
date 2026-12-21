//! Handing arrived messages to the application, strictly in order.
//!
//! A message is delivered only when it is the next id from its sender. There
//! is no patience after which a later id goes first: acknowledgement is
//! cumulative, so delivering 5 while 4 is missing would also tell the sender
//! that 4 is done, and the application above (revfs, chat) applies messages in
//! the order it receives them. A gap is filled by the sender's retransmission,
//! or closed by the sender's vacancy notice (`skip.rs`) -- never by guessing.

use crate::local_delivery::LocalDelivery;
use crate::{platform_timestamp_secs, Backend, MessageMetadata, UnderlyingSessionTransport, ILM};
use itertools::Itertools;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::Ordering;

impl<M, B, L, N> ILM<M, B, L, N>
where
    M: MessageMetadata + Clone + Send + Sync + Serialize + for<'de> Deserialize<'de> + 'static,
    B: Backend<M> + Send + Sync + 'static,
    L: LocalDelivery<M> + Send + Sync + 'static,
    N: UnderlyingSessionTransport<Message = M> + Send + Sync + 'static,
{
    pub(crate) async fn process_inbound(&self) {
        let pending_messages = match self.backend.get_pending_inbound().await {
            Ok(messages) => messages,
            Err(e) => {
                log::error!(target: "ism", "Failed to get pending inbound messages: {e:?}");
                // A failed read is not an empty queue.
                return;
            }
        };

        self.inbound_may_have_work
            .store(!pending_messages.is_empty(), Ordering::Relaxed);
        self.inbound_queued
            .store(pending_messages.len(), Ordering::Relaxed);

        // De-duplicated by (source, id), NOT by id alone: ids are per-peer
        // counters, so two peers' ids collide. Grouped by sender, ascending,
        // because deliverability is per peer.
        let mut by_peer: HashMap<M::PeerId, Vec<M>> = HashMap::new();
        for message in pending_messages
            .into_iter()
            .unique_by(|r| (r.source_id(), r.message_id()))
        {
            by_peer
                .entry(message.source_id())
                .or_default()
                .push(message);
        }
        for group in by_peer.values_mut() {
            group.sort_by_key(|m| m.message_id());
        }

        let guard = self.local_delivery.lock().await;
        let Some(delivery) = guard.as_ref() else {
            log::warn!(target: "ism", "Unable to deliver messages since local delivery has been dropped");
            return;
        };
        for (peer_id, group) in by_peer {
            for (position, message) in group.into_iter().enumerate() {
                // Stopped: nothing more is handed over; what is, is recorded (recording.rs).
                if !self.can_run() {
                    return;
                }
                if !self
                    .deliver_one(delivery, peer_id, message, position == 0)
                    .await
                {
                    break;
                }
            }
        }
    }

    /// Deliver one message if it is the next from `peer_id`. Returns false when
    /// nothing behind it from the same peer may go on this pass.
    async fn deliver_one(
        &self,
        delivery: &L,
        peer_id: M::PeerId,
        message: M,
        first_pending: bool,
    ) -> bool {
        let message_id = message.message_id();

        // At or below the DURABLE frontier: delivered, in this process or a
        // previous one -- or stepped over, because another holder of the
        // sender's account declared it vacant (skip.rs) while this one was
        // lost on the wire. Re-ACK, do not just drop it: the sender is still
        // waiting. With the FRONTIER, not this id. An ACK of this id tells a
        // sender that sent it "delivered", which a stepped-over message never
        // was; the frontier, past anything that sender sent, tells it the
        // frontier was reached by another numbering, so it renumbers what is
        // queued and sends it again (sent_through.rs): at worst a duplicate,
        // never a loss.
        if self.tracker.safe_to_ack(&peer_id, &message_id) {
            let frontier = self
                .tracker
                .last_delivered
                .get(&peer_id)
                .map_or(message_id, |v| *v);
            log::info!(target: "ism", "[ILM-ACK] msg_id={message_id} from peer {peer_id} is at or below the frontier; re-ACKing the frontier {frontier}");
            self.acknowledge_through(peer_id, frontier).await;
            if let Err(e) = self
                .backend
                .clear_message_inbound(peer_id, message_id)
                .await
            {
                log::error!(target: "ism", "Failed to clear delivered message: {e:?}");
            }
            return true;
        }

        // A gap. Hold it, and everything behind it: the group is ascending.
        if !self
            .tracker
            .is_next_deliverable(&peer_id, &message_id, first_pending)
        {
            log::debug!(target: "ism", "[ILM-INBOUND] Holding msg_id={message_id} from peer {peer_id}: waiting for the gap beneath it");
            return false;
        }

        if let Err(e) = delivery.deliver(message.clone()).await {
            // Left in the backend and the frontier not advanced, so the next
            // cycle tries this same id again rather than stepping over it.
            log::error!(target: "ism", "Failed to deliver message {message:?}: {e:?}");
            return false;
        }

        let _recording = self.recording.begin();
        #[cfg(feature = "test-seams")]
        crate::test_seams::recording_held(
            M::account_of(&self.network.local_id()),
            &self.is_running,
        )
        .await;
        // The application has it. The store records that -- row removed,
        // frontier advanced -- in ONE operation, and only then is the sender
        // told. The handoff itself is outside any store, so a crash between it
        // and this commit delivers the message again on restart: at least
        // once, with the duplicate dropped by message id in the layer above.
        if let Err(e) = self
            .tracker
            .commit_frontier(peer_id, message_id, &[message_id])
            .await
        {
            log::error!(target: "ism", "[ILM-INBOUND] Delivered msg_id={message_id} from peer {peer_id} but could not record it ({e:?}); NOT acknowledging, it will be delivered again");
            return false;
        }
        log::info!(target: "ism", "[ILM-INBOUND] Delivered msg_id={message_id} from peer {peer_id}");
        self.tracker
            .has_delivered
            .insert((peer_id, message_id), platform_timestamp_secs());
        self.acknowledge(&message).await;
        true
    }
}
