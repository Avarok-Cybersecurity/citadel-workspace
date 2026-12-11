//! One account's view of its conversation records: where each lives, how it
//! loads, and appending.
//!
//! Ported from the web UI's message-pagination-store.ts and the page operations
//! it calls, which it replaces as the single writer. Every function assumes the
//! caller holds the conversation's lock (engine.rs); none of them locks.

use super::kv::{ConversationKv, KvResult, Written};
use super::stored;
use citadel_internal_service_types::{ConversationMessage, ConversationMetadata, ConversationPage};

pub(crate) const PAGINATED_PREFIX: &str = "msgs_with_peer_";
pub(crate) const MESSAGES_PER_PAGE: usize = 50;

/// What an append stored, and the conversation's metadata after it.
pub(crate) struct Appended {
    pub message: ConversationMessage,
    pub metadata: ConversationMetadata,
}

pub(crate) struct Store<'a> {
    pub(crate) kv: &'a dyn ConversationKv,
    /// The account whose conversations these are.
    pub(crate) own: u64,
}

/// Every key is scoped by the owning account. A record under the peer alone
/// was written before that and is never read.
pub(crate) fn scoped(own: u64, peer: u64) -> String {
    format!("{}{peer}", own_prefix(own))
}

/// The prefix of every one of this account's conversation keys.
pub(crate) fn own_prefix(own: u64) -> String {
    format!("{PAGINATED_PREFIX}{own}_with_")
}

fn stored_err(e: stored::StoredError) -> String {
    e.0
}

impl Store<'_> {
    async fn metadata_at(&self, key: &str) -> KvResult<Option<ConversationMetadata>> {
        match self.kv.get(key).await? {
            Some(bytes) => stored::decode_metadata(&bytes)
                .map(Some)
                .map_err(stored_err),
            None => Ok(None),
        }
    }

    async fn page_at(&self, key: &str) -> KvResult<Option<ConversationPage>> {
        match self.kv.get(key).await? {
            Some(bytes) => stored::decode_page(&bytes).map(Some).map_err(stored_err),
            None => Ok(None),
        }
    }

    pub(crate) async fn load_metadata(&self, peer: u64) -> KvResult<Option<ConversationMetadata>> {
        let found = self
            .metadata_at(&format!("{}_metadata", scoped(self.own, peer)))
            .await?;
        Ok(found.filter(|m| m.owner_cid == self.own))
    }

    pub(crate) async fn load_page(
        &self,
        peer: u64,
        number: u32,
    ) -> KvResult<Option<ConversationPage>> {
        self.page_at(&format!("{}_{number}", scoped(self.own, peer)))
            .await
    }

    pub(crate) async fn save_metadata(&self, metadata: &ConversationMetadata) -> KvResult<()> {
        self.kv.change(vec![self.metadata_write(metadata)?]).await
    }

    pub(crate) fn metadata_write(&self, metadata: &ConversationMetadata) -> KvResult<Written> {
        let key = format!("{}_metadata", scoped(self.own, metadata.peer_cid));
        let bytes = stored::encode_metadata(metadata).map_err(stored_err)?;
        Ok((key, Some(bytes)))
    }

    pub(crate) async fn save_page(&self, page: &ConversationPage) -> KvResult<()> {
        self.kv.change(vec![self.page_write(page)?]).await
    }

    pub(crate) fn page_write(&self, page: &ConversationPage) -> KvResult<Written> {
        let key = format!("{}_{}", scoped(self.own, page.peer_cid), page.page_number);
        let bytes = stored::encode_page(page).map_err(stored_err)?;
        Ok((key, Some(bytes)))
    }

    /// Append `message`, unless it is already stored (a redelivery) or was deleted. `Ok(None)` is
    /// either; `Ok(Some)` is what was stored, with all that had come for it earlier applied.
    pub(crate) async fn append(
        &self,
        peer: u64,
        message: &ConversationMessage,
        peer_username: Option<String>,
        now: f64,
    ) -> KvResult<Option<Appended>> {
        let existing = self.load_metadata(peer).await?;
        let is_new = existing.is_none();
        let mut metadata = existing.unwrap_or(ConversationMetadata {
            peer_cid: peer,
            owner_cid: self.own,
            peer_username,
            total_message_count: 0.0,
            oldest_message_timestamp: message.timestamp,
            newest_message_timestamp: message.timestamp,
            latest_page: 0,
            messages_per_page: MESSAGES_PER_PAGE as u32,
            unread_count: 0.0,
            last_message_index: 0.0,
            last_updated: now,
        });

        let mut page = self
            .load_page(peer, metadata.latest_page)
            .await?
            .unwrap_or_else(|| empty_page(peer, metadata.latest_page, message.timestamp));

        // Before the rollover: rolling over replaces the page with an empty one,
        // and a duplicate arriving as a page filled would be compared to nothing.
        if self
            .already_stored(peer, &metadata, &page, &message.id, message.index)
            .await?
        {
            return Ok(None);
        }
        let mut message = ConversationMessage {
            stored_at: Some(now),
            ..message.clone()
        };
        let mut changes = self.load_changes(peer).await?;
        let waiting = changes.waiting.len();
        let wanted = changes.settle(&mut message);
        let mut writes: Vec<Written> = Vec::new();
        if changes.waiting.len() != waiting {
            let settled = super::changes::encode(&changes)?;
            writes.push((self.changes_key(peer), Some(settled)));
        }
        if !wanted {
            self.kv.change(writes).await?;
            return Ok(None);
        }
        if page.messages.len() >= MESSAGES_PER_PAGE {
            metadata.latest_page += 1;
            page = empty_page(peer, metadata.latest_page, message.timestamp);
        }

        place(&mut page, message.clone());
        record_append(&mut metadata, &message, is_new, self.own, now);
        // Page first, pointer last: the metadata is the only pointer to the page.
        writes.push(self.page_write(&page)?);
        writes.push(self.metadata_write(&metadata)?);
        self.kv.change(writes).await?;
        Ok(Some(Appended { message, metadata }))
    }

    async fn already_stored(
        &self,
        peer: u64,
        metadata: &ConversationMetadata,
        page: &ConversationPage,
        id: &str,
        index: f64,
    ) -> KvResult<bool> {
        if page.messages.iter().any(|m| m.id == id) {
            return Ok(true);
        }
        // Every stored message's index is at most `last_message_index` (record_append), so one
        // above it cannot be stored yet; one at or below it may be a copy of any age -- a message
        // sent again days later (requeue.rs) -- and is looked for on every page.
        if index > metadata.last_message_index {
            return Ok(false);
        }
        Ok(self.find(peer, id).await?.is_some())
    }

    /// The newest-first search every per-message change starts with.
    pub(crate) async fn find(
        &self,
        peer: u64,
        id: &str,
    ) -> KvResult<Option<(ConversationMetadata, ConversationPage, usize)>> {
        let Some(metadata) = self.load_metadata(peer).await? else {
            return Ok(None);
        };
        for number in (0..=metadata.latest_page).rev() {
            if let Some(page) = self.load_page(peer, number).await? {
                if let Some(index) = page.messages.iter().position(|m| m.id == id) {
                    return Ok(Some((metadata, page, index)));
                }
            }
        }
        Ok(None)
    }

    /// Change one stored message with `change`, which returns whether it did.
    pub(crate) async fn update(
        &self,
        peer: u64,
        id: &str,
        change: impl FnOnce(&mut ConversationMessage) -> bool,
    ) -> KvResult<Option<ConversationMessage>> {
        let Some((_, mut page, index)) = self.find(peer, id).await? else {
            return Ok(None);
        };
        if !change(&mut page.messages[index]) {
            return Ok(None);
        }
        let changed = page.messages[index].clone();
        self.save_page(&page).await?;
        Ok(Some(changed))
    }
}

pub(crate) use super::store_rules::status_advances;
use super::store_rules::{empty_page, place, record_append};
