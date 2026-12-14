//! Read receipts both ways, on the live link only (`ConversationIo::send_plain`): one that
//! arrives reads everything before it too, and the newest one is said again when the link comes
//! up, so a lost receipt never leaves a message unread for good.

use super::command::{self, AckKind, Inbound};
use super::engine::{preferences, store, to_peer_plain, Change, Engine};
use super::io::ConversationIo;
use citadel_internal_service_types::ConversationEventKind;
use citadel_sdk::logging::{debug, warn};

impl Engine {
    /// `peer` read `id`, and so everything before it. One not stored here goes the way of any
    /// other receipt (kept for when it arrives, elsewhere.rs).
    pub(super) async fn read_receipt(
        &self,
        io: &dyn ConversationIo,
        cid: u64,
        peer: u64,
        id: String,
    ) -> bool {
        let read = {
            let _held = self.lock(cid, peer).await;
            store(io, cid).read_through(peer, &id).await
        };
        match read {
            Ok(None) => {
                let ack = Inbound::Ack {
                    kind: AckKind::Read,
                    message_id: id,
                };
                self.revision(io, cid, peer, ack).await
            }
            Ok(Some(read)) => {
                for message in read {
                    self.status_to_own_devices(io, cid, peer, &message).await;
                    let change = Change::message(ConversationEventKind::Updated, message);
                    self.announce(io, cid, peer, change).await;
                }
                true
            }
            Err(e) => {
                warn!(target: "citadel", "[CONVERSATIONS] {cid}: read receipt from {peer} not applied: {e}");
                false
            }
        }
    }

    /// The link to `peer` came up: say again which of its messages was read last.
    pub(crate) async fn repeat_last_read(&self, io: &dyn ConversationIo, cid: u64, peer: u64) {
        match preferences(io, cid).await {
            Ok(prefs) if prefs.send_read_receipts => {}
            Ok(_) => return,
            Err(e) => {
                debug!(target: "citadel", "[CONVERSATIONS] {cid}: no preferences, no read receipt to {peer}: {e}");
                return;
            }
        }
        let last = {
            let _held = self.lock(cid, peer).await;
            store(io, cid).last_read_from(peer).await
        };
        let id = match last {
            Ok(Some(id)) => id,
            Ok(None) => return,
            Err(e) => {
                debug!(target: "citadel", "[CONVERSATIONS] {cid}: last read message from {peer} not found: {e}");
                return;
            }
        };
        let receipt = command::ack(AckKind::Read, &id, io.now_ms());
        if let Err(e) = to_peer_plain(io, cid, peer, receipt).await {
            debug!(target: "citadel", "[CONVERSATIONS] {cid}: read receipt to {peer} not said again: {e}");
        }
    }
}

#[cfg(test)]
#[path = "read_receipts_tests.rs"]
mod tests;
