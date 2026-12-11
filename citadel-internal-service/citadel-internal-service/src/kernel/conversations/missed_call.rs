//! A call that rang while no window of the account was open: kept in the conversation as a
//! missed call. The ring itself is ephemeral -- of use now or never -- so without this the
//! person learned of the call only if they happened to catch the notice.
//!
//! One-to-one calls only: a group call's invite belongs to its room, not to a conversation
//! with the one member who rang.

use super::cbor::Value;
use super::engine::{store, Change, Engine};
use super::envelope::{raw_envelope, received};
use super::io::ConversationIo;
use citadel_internal_service_types::{
    ConversationEventKind, ConversationMessage, MessageStatus, MessageType,
};
use citadel_sdk::logging::warn;

#[derive(Debug, PartialEq)]
pub(crate) struct Invite {
    pub call_id: String,
    pub video: bool,
}

/// The one-to-one call these bytes invite to, if they are a `CallInvite`.
pub(crate) fn invite_of(bytes: &[u8]) -> Option<Invite> {
    let command = Value::decode(bytes).ok()?;
    if command.get("type").and_then(Value::as_str) != Some("CallSignal") {
        return None;
    }
    let payload = command.get("payload")?;
    if payload.get("kind").and_then(Value::as_str) != Some("CallInvite")
        || payload.get("group").is_some_and(|g| *g != Value::Null)
    {
        return None;
    }
    Some(Invite {
        call_id: payload.get("call_id")?.as_str()?.to_string(),
        video: payload
            .get("media")
            .and_then(|m| m.get("video"))
            .and_then(Value::as_bool)
            .unwrap_or(false),
    })
}

pub(crate) fn missed_call_text(name: &str, video: bool) -> String {
    let kind = if video { "video call" } else { "call" };
    format!("Missed {kind} from {name}")
}

impl Engine {
    /// Records `invite` from `peer` as missed. The id is the call's, so a repeated ring of the
    /// same call is one record.
    pub(super) async fn missed_call(
        &self,
        io: &dyn ConversationIo,
        cid: u64,
        peer: u64,
        invite: Invite,
    ) -> bool {
        let mut envelope = raw_envelope(io, cid, peer).await;
        envelope.sender_cid = peer;
        envelope.recipient_cid = cid;
        envelope.message_id = format!("missed-call-{}", invite.call_id);
        let username = io.peer_username(cid, peer);
        let name = username.clone().unwrap_or_else(|| peer.to_string());
        let message = ConversationMessage {
            status: MessageStatus::Delivered,
            message_type: MessageType::SystemNotice,
            ..received(
                &envelope,
                missed_call_text(&name, invite.video),
                io.now_ms(),
            )
        };
        let appended = {
            let _held = self.lock(cid, peer).await;
            store(io, cid)
                .append(peer, &message, username, io.now_ms())
                .await
        };
        match appended {
            Ok(Some(metadata)) => {
                let mut change = Change::message(ConversationEventKind::Appended, message);
                change.metadata = Some(metadata);
                self.announce(io, cid, peer, change).await;
                true
            }
            Ok(None) => true,
            Err(e) => {
                warn!(target: "citadel", "[CONVERSATIONS] {cid}: could not record a missed call from {peer}: {e}; ILM will deliver the ring again");
                false
            }
        }
    }
}
