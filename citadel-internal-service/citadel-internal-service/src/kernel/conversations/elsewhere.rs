//! What the engine does about a message it does not hold because another agent of this computer
//! does: a change that comes for it is kept until it is here (changes.rs), and the messages the
//! other agent hands over are taken in.

use super::changes::ChangeTo;
use super::command::{AckKind, Inbound};
use super::engine::Engine;
#[cfg(not(target_arch = "wasm32"))]
use super::engine::{store, Change};
use super::io::ConversationIo;
use super::kv::KvResult;
#[cfg(not(target_arch = "wasm32"))]
use super::unsent::mark_unsent;
#[cfg(not(target_arch = "wasm32"))]
use citadel_internal_service_types::ConversationEventKind;
use citadel_internal_service_types::{EarlierMessages, MessagePatch, MessageStatus, Reaction};

pub(super) fn status_of(kind: AckKind) -> MessageStatus {
    match kind {
        AckKind::Delivered => MessageStatus::Delivered,
        AckKind::Read => MessageStatus::Read,
        AckKind::Failed => MessageStatus::Failed,
    }
}

/// The change `status` makes: what a receipt, a peer's or ILM's, says of a message.
pub(super) fn status_change(status: MessageStatus) -> ChangeTo {
    ChangeTo::Patch(MessagePatch {
        status: Some(status),
        ..MessagePatch::default()
    })
}

impl Inbound {
    /// What this command from `by` changes, and in which message; `None` if it changes none.
    pub(super) fn change(&self, by: u64) -> Option<(String, ChangeTo)> {
        Some(match self {
            Inbound::Edit {
                target,
                contents,
                edited_at,
            } => {
                let (contents, edited_at) = (contents.clone(), *edited_at);
                let edit = ChangeTo::Edit {
                    by,
                    contents,
                    edited_at,
                };
                (target.clone(), edit)
            }
            Inbound::Delete { target } => (target.clone(), ChangeTo::Delete { by }),
            Inbound::Reaction {
                target,
                emoji,
                active,
                at,
            } => {
                let reaction = Reaction {
                    emoji: emoji.clone(),
                    reactor_cid: by,
                    at: *at,
                    active: *active,
                };
                (target.clone(), ChangeTo::React(reaction))
            }
            Inbound::Ack { kind, message_id } => {
                (message_id.clone(), status_change(status_of(*kind)))
            }
            _ => return None,
        })
    }
}

impl Engine {
    /// Why the message `id` cannot be changed: it is not here, and may be with the other agent.
    pub(super) async fn missing(
        &self,
        io: &dyn ConversationIo,
        cid: u64,
        peer: u64,
        id: &str,
    ) -> KvResult<String> {
        Ok(match self.earlier(io, cid, peer).await? {
            EarlierMessages::AllHere => format!("No message {id} in this conversation"),
            _ => "The Citadel Agent on this computer keeps that message. Start it, then try again."
                .into(),
        })
    }
}

/// The messages of `own`'s the other agent saved and had not seen leave. It may have handed them
/// over since: a start asks the queue that came with the account, and hands over only what is
/// not in it (requeue.rs).
#[cfg(not(target_arch = "wasm32"))]
fn still_to_send(theirs: &super::merge::Records, own: u64) -> Vec<String> {
    let messages = theirs.pages.iter().flat_map(|page| &page.messages);
    messages
        .filter(|m| {
            m.sender_cid == own
                && m.recipient_cid != own
                && m.transfer_id.is_none()
                && m.status == MessageStatus::Pending
        })
        .map(|m| m.id.clone())
        .collect()
}

#[cfg(not(target_arch = "wasm32"))]
impl Engine {
    /// Takes in the records of `cid`'s conversation with `peer` another agent of this computer
    /// kept, tells the windows, and lets go of what the account's retention no longer keeps.
    pub(crate) async fn take_in(
        &self,
        io: &dyn ConversationIo,
        cid: u64,
        peer: u64,
        theirs: super::merge::Records,
    ) -> KvResult<()> {
        let waiting = still_to_send(&theirs, cid);
        let new = {
            let _held = self.lock(cid, peer).await;
            // First: cut short, the ids name messages not yet here, which the next start drops.
            for id in &waiting {
                mark_unsent(io.kv(), cid, peer, id).await?;
            }
            store(io, cid).merge(peer, theirs, io.now_ms()).await?
        };
        if new {
            self.announce(io, cid, peer, Change::whole(ConversationEventKind::Merged))
                .await;
            self.sweep(io, cid).await;
        }
        Ok(())
    }
}
