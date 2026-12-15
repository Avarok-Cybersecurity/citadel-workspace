//! Messages and envelopes built from one another.

use super::command::{self, Envelope};
use super::engine::store;
use super::io::ConversationIo;
use citadel_internal_service_types::{ConversationMessage, MessageStatus, MessageType};

/// A message built from an envelope; the caller sets sender, recipient, status.
pub(crate) fn received(
    envelope: &Envelope,
    content: String,
    timestamp: f64,
) -> ConversationMessage {
    ConversationMessage {
        id: envelope.message_id.clone(),
        content,
        sender_cid: envelope.sender_cid,
        recipient_cid: envelope.recipient_cid,
        timestamp,
        index: envelope.index,
        status: MessageStatus::Pending,
        error: None,
        reply_to: envelope.reply_to.clone(),
        edited_at: None,
        reactions: None,
        mentions: envelope.mentions.clone(),
        attachments: envelope.attachments.clone(),
        message_type: envelope.message_type,
        document_id: envelope.document_id.clone(),
        document_title: envelope.document_title.clone(),
        link_preview: envelope.link_preview.clone(),
        transfer_id: None,
        file_name: None,
        file_size: None,
        file_type: None,
        file_thumbnail: None,
        transfer_mode: None,
        transfer_state: None,
        transfer_progress: None,
        virtual_path: None,
        stored_at: None,
        held_by_server: None,
    }
}

/// The envelope a non-chat command goes out in (`sendRawMessage`): a fresh id
/// and the conversation's current index, not incremented.
pub(crate) async fn raw_envelope(io: &dyn ConversationIo, cid: u64, peer: u64) -> Envelope {
    let index = store(io, cid)
        .load_metadata(peer)
        .await
        .ok()
        .flatten()
        .map_or(0.0, |m| m.last_message_index);
    Envelope {
        sender_cid: cid,
        recipient_cid: peer,
        message_id: io.new_id(),
        index,
        reply_to: None,
        mentions: None,
        attachments: None,
        message_type: MessageType::Text,
        document_id: None,
        document_title: None,
        link_preview: None,
    }
}

/// The envelope `message` went out in: the inverse of [`received`], so a message sent again
/// carries its own id, index and time.
pub(crate) fn envelope_of(message: &ConversationMessage) -> Envelope {
    Envelope {
        sender_cid: message.sender_cid,
        recipient_cid: message.recipient_cid,
        message_id: message.id.clone(),
        index: message.index,
        reply_to: message.reply_to.clone(),
        mentions: message.mentions.clone(),
        attachments: message.attachments.clone(),
        message_type: message.message_type,
        document_id: message.document_id.clone(),
        document_title: message.document_title.clone(),
        link_preview: message.link_preview.clone(),
    }
}

/// The bytes `message` goes to the peer as, the first time and every time after.
pub(crate) fn wire_bytes(message: &ConversationMessage) -> Vec<u8> {
    command::messaging_layer(
        command::message_layer(&message.content, message.timestamp),
        &envelope_of(message),
    )
}
