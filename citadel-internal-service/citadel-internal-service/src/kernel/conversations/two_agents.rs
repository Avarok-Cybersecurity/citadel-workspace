//! Two agents' stores of one conversation, for the tests that bring them together.

use super::kv::MemoryKv;
use super::store::Store;
use super::store_merge::records_of;
use citadel_internal_service_types::{
    ConversationMessage, ConversationMetadata, MessageStatus, MessageType,
};

pub(crate) const ME: u64 = 1001;
pub(crate) const PEER: u64 = 2002;

pub(crate) fn said(id: &str, from: u64, at: f64, status: MessageStatus) -> ConversationMessage {
    ConversationMessage {
        id: id.into(),
        content: format!("text of {id}"),
        sender_cid: from,
        recipient_cid: if from == ME { PEER } else { ME },
        timestamp: at,
        index: at,
        status,
        error: None,
        reply_to: None,
        edited_at: None,
        reactions: None,
        mentions: None,
        attachments: None,
        message_type: MessageType::Text,
        document_id: None,
        document_title: None,
        link_preview: None,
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

/// From the peer, and delivered.
pub(crate) fn heard(id: &str, at: f64) -> ConversationMessage {
    said(id, PEER, at, MessageStatus::Delivered)
}

/// One agent's store of the conversation.
#[derive(Default)]
pub(crate) struct Agent(pub MemoryKv);

impl Agent {
    pub(crate) fn store(&self) -> Store<'_> {
        Store {
            kv: &self.0,
            own: ME,
        }
    }

    /// Stores `message` as it arrives: at its own time.
    pub(crate) async fn has(&self, message: ConversationMessage) -> &Self {
        let at = message.timestamp;
        self.has_at(message, at).await
    }

    pub(crate) async fn has_at(&self, message: ConversationMessage, now: f64) -> &Self {
        let s = self.store();
        let stored = s.append(PEER, &message, Some("bob".into()), now);
        let _known = stored.await.unwrap();
        self
    }

    /// Merges what `other` has into this one, and says whether that changed anything.
    pub(crate) async fn takes(&self, other: &Agent, now: f64) -> bool {
        let theirs = records_of(&other.store(), PEER).await.unwrap();
        self.store().merge(PEER, theirs, now).await.unwrap()
    }

    pub(crate) async fn all(&self) -> Vec<ConversationMessage> {
        let records = records_of(&self.store(), PEER).await.unwrap();
        records.pages.into_iter().flat_map(|p| p.messages).collect()
    }

    pub(crate) async fn ids(&self) -> Vec<String> {
        self.all().await.into_iter().map(|m| m.id).collect()
    }

    pub(crate) async fn one(&self, id: &str) -> ConversationMessage {
        let all = self.all().await;
        all.into_iter().find(|m| m.id == id).expect("a message")
    }

    pub(crate) async fn metadata(&self) -> Option<ConversationMetadata> {
        self.store().load_metadata(PEER).await.unwrap()
    }
}
