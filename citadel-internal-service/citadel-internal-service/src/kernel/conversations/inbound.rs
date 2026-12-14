//! A P2P message the account's ILM delivered: stored, acknowledged, announced.
//!
//! Ported from the web UI's message-handler-routing.ts and the inbound handlers
//! it dispatches to, which no longer write: the agent does, once, whether or
//! not a window is open. What it returns is ILM's acknowledgement: `true`
//! means "handled, retire it", `false` means "not yet, deliver it again".

use super::command::{self, AckKind, Envelope, Inbound};
use super::elsewhere::status_of;
use super::engine::{preferences, store, to_peer_plain, Change, Engine};
use super::envelope::{raw_envelope, received};
use super::io::ConversationIo;
use super::store_mutations::{Revised, Revision};
use crate::kernel::notices::decide::NoticeSource;
use citadel_internal_service_types::{
    ConversationEventKind, ConversationMessage, InternalServiceResponse, MessageNotification,
    MessageStatus, MessageType, Reaction,
};
use citadel_sdk::logging::{debug, warn};

impl Engine {
    pub(crate) async fn delivered(&self, io: &dyn ConversationIo, n: MessageNotification) -> bool {
        let (cid, peer) = (n.cid, n.peer_cid);
        match command::read(&n.message) {
            // Not the store's (file transfer, RE-VFS, anything unknown): only a
            // window can act on it. Kept for one if none is attached, never left
            // to ILM, which would hold every later frame from the peer behind it.
            None | Some(Inbound::ForAWindow) => self.for_a_window(io, n).await,
            // Of use now or never.
            Some(Inbound::Ephemeral) => {
                let missed = super::missed_call::invite_of(&n.message);
                if command::is_call_invite(&n.message) {
                    let peer_username = io.peer_username(cid, peer);
                    io.raise_notice(
                        cid,
                        NoticeSource::IncomingCall {
                            peer,
                            peer_username,
                        },
                    );
                }
                let windows = io.publish(cid, InternalServiceResponse::MessageNotification(n));
                match missed {
                    Some(invite) if windows == 0 => self.missed_call(io, cid, peer, invite).await,
                    _ => true,
                }
            }
            // The account is here whenever its agent is: answer for it.
            Some(Inbound::CheckState) => {
                let envelope = raw_envelope(io, cid, peer).await;
                let bytes = command::messaging_layer(command::check_state_response(), &envelope);
                if let Err(e) = to_peer_plain(io, cid, peer, bytes).await {
                    debug!(target: "citadel", "[CONVERSATIONS] {cid}: could not answer {peer}'s CheckState: {e}");
                }
                true
            }
            Some(Inbound::Message {
                envelope,
                contents,
                timestamp,
            }) => {
                self.incoming(io, cid, peer, envelope, contents, timestamp)
                    .await
            }
            Some(Inbound::Ack {
                kind: AckKind::Read,
                message_id,
            }) => self.read_receipt(io, cid, peer, message_id).await,
            Some(other) => self.revision(io, cid, peer, other).await,
        }
    }

    async fn incoming(
        &self,
        io: &dyn ConversationIo,
        cid: u64,
        peer: u64,
        envelope: Envelope,
        contents: String,
        timestamp: f64,
    ) -> bool {
        let Ok(prefs) = preferences(io, cid).await else {
            return false;
        };
        if !prefs.accept_requests_from_strangers && !io.knows_peer(cid, peer).await {
            // Hidden, as the UI hides it: not stored, not acknowledged to the sender.
            return true;
        }
        let message = ConversationMessage {
            // The transport peer, never the payload's `sender_cid`, which the
            // peer chose: a forged one would render as "You".
            sender_cid: peer,
            recipient_cid: cid,
            status: MessageStatus::Delivered,
            ..received(&envelope, contents, timestamp)
        };
        self.store_and_ack(io, cid, peer, message).await
    }

    /// Store `message` and send the app-level "delivered" (also for a duplicate:
    /// the sender asking again means it never saw the first one).
    async fn store_and_ack(
        &self,
        io: &dyn ConversationIo,
        cid: u64,
        peer: u64,
        message: ConversationMessage,
    ) -> bool {
        let username = io.peer_username(cid, peer);
        let username_for_notice = username.clone();
        let appended = {
            let _held = self.lock(cid, peer).await;
            let s = store(io, cid);
            let appended = s
                .append(peer, &message, username.clone(), io.now_ms())
                .await;
            // A name learned since the conversation began is kept, as the UI's
            // 'p2p:peer-registered' listener kept it.
            if let (Ok(_), Some(name)) = (&appended, &username) {
                if let Err(e) = s.set_peer_username(peer, name, io.now_ms()).await {
                    warn!(target: "citadel", "[CONVERSATIONS] {cid}: peer name not recorded: {e}");
                }
            }
            appended
        };
        match appended {
            Err(e) => {
                warn!(target: "citadel", "[CONVERSATIONS] {cid}: could not store {}: {e}; ILM will deliver it again", message.id);
                false
            }
            Ok(added) => {
                let ack = command::ack(AckKind::Delivered, &message.id, io.now_ms());
                // ILM's own acknowledgement is what marks it delivered (ilm/acks.rs); this receipt
                // only says so sooner, so a lost one costs nothing.
                if let Err(e) = to_peer_plain(io, cid, peer, ack).await {
                    debug!(target: "citadel", "[CONVERSATIONS] {cid}: delivery receipt to {peer} not sent: {e}");
                }
                if let Some(stored) = added {
                    if matches!(
                        message.message_type,
                        MessageType::Text | MessageType::Markdown
                    ) {
                        let text = stored.message.content.clone();
                        let source = NoticeSource::Message {
                            peer,
                            peer_username: username_for_notice,
                            text,
                        };
                        io.raise_notice(cid, source);
                    }
                    self.announce(io, cid, peer, Change::appended(stored)).await;
                }
                true
            }
        }
    }

    pub(super) async fn revision(
        &self,
        io: &dyn ConversationIo,
        cid: u64,
        peer: u64,
        command: Inbound,
    ) -> bool {
        let now = io.now_ms();
        let is_ack = matches!(command, Inbound::Ack { .. });
        let for_later = command.change(peer);
        let result = {
            let _held = self.lock(cid, peer).await;
            let s = store(io, cid);
            let done = match command {
                Inbound::Edit {
                    target,
                    contents,
                    edited_at,
                } => s
                    .revise(
                        peer,
                        &target,
                        peer,
                        Revision::Edit {
                            contents,
                            edited_at,
                        },
                        now,
                    )
                    .await
                    .map(|r| applied(r, ConversationEventKind::Updated)),
                Inbound::Delete { target } => s
                    .revise(peer, &target, peer, Revision::Delete, now)
                    .await
                    .map(|r| applied(r, ConversationEventKind::Removed)),
                Inbound::Reaction {
                    target,
                    emoji,
                    active,
                    at,
                } => s
                    .react(
                        peer,
                        &target,
                        &Reaction {
                            emoji,
                            reactor_cid: peer,
                            at,
                            active,
                        },
                    )
                    .await
                    .map(|m| m.map(|m| Change::message(ConversationEventKind::Updated, m))),
                Inbound::Ack { kind, message_id } => s
                    .set_status(peer, &message_id, status_of(kind), None)
                    .await
                    .map(|m| m.map(|m| Change::message(ConversationEventKind::Updated, m))),
                Inbound::Screenshot { envelope, taken_at } => {
                    drop(_held);
                    return self.screenshot(io, cid, peer, envelope, taken_at).await;
                }
                _ => Ok(None),
            };
            match (done, for_later) {
                (Ok(None), Some((id, change))) => {
                    let kept = s.keep_if_elsewhere(peer, &id, change).await;
                    kept.map(|()| None)
                }
                (done, _) => done,
            }
        };
        match result {
            Ok(Some(change)) => {
                if let Some(message) = change.message.as_ref().filter(|_| is_ack) {
                    self.status_to_own_devices(io, cid, peer, message).await;
                }
                self.announce(io, cid, peer, change).await;
                true
            }
            Ok(None) => true,
            Err(e) => {
                warn!(target: "citadel", "[CONVERSATIONS] {cid}: could not apply a change from {peer}: {e}");
                false
            }
        }
    }
}

fn applied(result: Revised, kind: ConversationEventKind) -> Option<Change> {
    match result {
        Revised::Applied(m) => Some(Change::message(kind, *m)),
        Revised::NotSender | Revised::Unknown => None,
    }
}
