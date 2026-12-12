//! A message this account sent from another of its devices: recorded here, in the conversation
//! with the account it was sent to, as the account's own, so every device shows what was sent
//! from any of them. ILM carries the copy over the account's mailbox (kernel/ilm/own_mailbox.rs).
//!
//! What happened to a message after it was sent follows it: when the sending device learns it
//! was delivered or read, it tells the account's other devices, which mark their copy the same
//! (`status_to_own_devices`). Edits, deletions, reactions and anything of the moment (a ring,
//! typing) concern the device that sent them, and are taken and dropped.

use super::command::{self, AckKind, Inbound};
use super::elsewhere::{status_change, status_of};
use super::engine::{store, Change, Engine};
use super::envelope::received;
use super::io::ConversationIo;
use citadel_internal_service_types::{
    ConversationEventKind, ConversationMessage, MessageNotification, MessageStatus,
};
use citadel_sdk::logging::warn;
use futures::future::BoxFuture;

impl Engine {
    /// `n.peer_cid` is the account the message was sent to. `false`: not recorded yet.
    pub(crate) async fn own_copy(
        &self,
        io: &dyn ConversationIo,
        cid: u64,
        n: MessageNotification,
    ) -> bool {
        let to = n.peer_cid;
        if to == cid {
            return true;
        }
        let (envelope, contents, timestamp) = match command::read(&n.message) {
            Some(Inbound::Message {
                envelope,
                contents,
                timestamp,
            }) => (envelope, contents, timestamp),
            Some(Inbound::Ack { kind, message_id }) => {
                return self.own_status(io, cid, to, &message_id, kind).await;
            }
            _ => return true,
        };
        let message = ConversationMessage {
            sender_cid: cid,
            recipient_cid: to,
            status: MessageStatus::Sent,
            ..received(&envelope, contents, timestamp)
        };
        let username = io.peer_username(cid, to);
        let appended = {
            let _held = self.lock(cid, to).await;
            store(io, cid)
                .append(to, &message, username, io.now_ms())
                .await
        };
        match appended {
            Err(e) => {
                warn!(target: "citadel", "[CONVERSATIONS] {cid}: a copy of {} sent from another device was not stored: {e}", message.id);
                false
            }
            Ok(None) => true,
            Ok(Some(stored)) => {
                self.announce(io, cid, to, Change::appended(stored)).await;
                true
            }
        }
    }

    /// Another device of this account learned what became of a message it sent to `to`.
    async fn own_status(
        &self,
        io: &dyn ConversationIo,
        cid: u64,
        to: u64,
        id: &str,
        kind: AckKind,
    ) -> bool {
        let updated = {
            let _held = self.lock(cid, to).await;
            let s = store(io, cid);
            match s.set_status(to, id, status_of(kind), None).await {
                Ok(None) => {
                    let change = status_change(status_of(kind));
                    s.keep_if_elsewhere(to, id, change).await.map(|()| None)
                }
                done => done,
            }
        };
        match updated {
            Err(e) => {
                warn!(target: "citadel", "[CONVERSATIONS] {cid}: another device's status for {id} was not stored: {e}");
                false
            }
            Ok(None) => true,
            Ok(Some(m)) => {
                let change = Change::message(ConversationEventKind::Updated, m);
                self.announce(io, cid, to, change).await;
                true
            }
        }
    }

    /// This device learned `message`'s new status: the account's other devices are told.
    pub(super) async fn status_to_own_devices(
        &self,
        io: &dyn ConversationIo,
        cid: u64,
        peer: u64,
        message: &ConversationMessage,
    ) {
        if let Some(told) = status_for_own_devices(io, cid, peer, message) {
            told.await;
        }
    }
}

/// Telling the account's other devices `message`'s new status, if it has one they show. The
/// future is the agent's own (`ConversationIo::to_own_devices`), so a caller that must not wait
/// on ILM can hand it to the runtime (acknowledged.rs).
pub(super) fn status_for_own_devices(
    io: &dyn ConversationIo,
    cid: u64,
    peer: u64,
    message: &ConversationMessage,
) -> Option<BoxFuture<'static, ()>> {
    let kind = match message.status {
        MessageStatus::Delivered => AckKind::Delivered,
        MessageStatus::Read => AckKind::Read,
        _ => return None,
    };
    if message.sender_cid != cid {
        return None;
    }
    let sent = io.to_own_devices(cid, peer, command::ack(kind, &message.id, io.now_ms()));
    let id = message.id.clone();
    Some(Box::pin(async move {
        if let Err(e) = sent.await {
            warn!(target: "citadel", "[CONVERSATIONS] {cid}: {id}'s status not passed to the other devices: {e}");
        }
    }))
}
