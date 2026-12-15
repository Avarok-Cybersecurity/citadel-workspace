//! The peer's ILM acknowledged messages of this account: they reached the peer's agent, which
//! stored them. That is "delivered", and it is ILM's to say -- ILM holds every message until
//! then (kernel/ilm/acks.rs). Nothing here keeps a second record of what is outstanding.

use super::command::{self, Inbound};
use super::elsewhere::status_change;
use super::engine::{store, Change, Engine};
use super::io::ConversationIo;
use super::kv::KvResult;
use super::own_copy::status_for_own_devices;
use citadel_internal_service_types::{ConversationEventKind, MessageStatus};

/// The conversation message id a P2P command carries, if it is a chat message.
pub(crate) fn chat_message_id(bytes: &[u8]) -> Option<String> {
    match command::read(bytes)? {
        Inbound::Message { envelope, .. } => Some(envelope.message_id),
        _ => None,
    }
}

impl Engine {
    /// Marks each of `ids` delivered, as the peer's own "delivered" receipt does (the status
    /// ladder never moves back, so a later receipt or a repeat is a no-op).
    pub(crate) async fn acknowledged(
        &self,
        io: &dyn ConversationIo,
        cid: u64,
        peer: u64,
        ids: &[String],
    ) -> KvResult<()> {
        let mut changed = Vec::new();
        {
            let _held = self.lock(cid, peer).await;
            let s = store(io, cid);
            for id in ids {
                let delivered = MessageStatus::Delivered;
                match s.set_status(peer, id, delivered, None).await? {
                    Some(m) => changed.push(m),
                    None => {
                        let change = status_change(delivered);
                        s.keep_if_elsewhere(peer, id, change).await?;
                    }
                }
            }
        }
        for m in changed {
            // ILM reports a delivery while it holds its fan-out record (ilm/acks.rs), and telling
            // the other devices queues into that same record: awaited here, the two wait on each
            // other for good. So the telling runs once this report has returned.
            if let Some(told) = status_for_own_devices(io, cid, peer, &m) {
                drop(crate::rt::spawn(told));
            }
            let change = Change::message(ConversationEventKind::Updated, m);
            self.announce(io, cid, peer, change).await;
        }
        Ok(())
    }

    /// The server holds each of `ids` for a device of `peer`'s that no live link reached
    /// (kernel/ilm/peer_mailbox.rs): marked on a message still "sent", which is all it is
    /// told for; a later status says more.
    pub(crate) async fn held_by_server(
        &self,
        io: &dyn ConversationIo,
        cid: u64,
        peer: u64,
        ids: &[String],
    ) -> KvResult<()> {
        let mut changed = Vec::new();
        {
            let _held = self.lock(cid, peer).await;
            let s = store(io, cid);
            for id in ids {
                let marked = s
                    .update(peer, id, |m| {
                        let fresh =
                            m.status == MessageStatus::Sent && m.held_by_server != Some(true);
                        if fresh {
                            m.held_by_server = Some(true);
                        }
                        fresh
                    })
                    .await?;
                changed.extend(marked);
            }
        }
        for m in changed {
            let change = Change::message(ConversationEventKind::Updated, m);
            self.announce(io, cid, peer, change).await;
        }
        Ok(())
    }
}
