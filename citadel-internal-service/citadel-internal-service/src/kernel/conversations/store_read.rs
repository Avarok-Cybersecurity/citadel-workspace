//! Read receipts as "read up to here". A receipt travels on the live link only, so one can be
//! lost; the next one, or the one said again when the link comes up, makes up for it.

use super::kv::KvResult;
use super::store::Store;
use citadel_internal_service_types::{ConversationMessage, MessageStatus};

/// What a read receipt moves to read: a message that reached the peer. A pending or failed one
/// may never have, so a later receipt says nothing about it.
fn reached_the_peer(status: MessageStatus) -> bool {
    matches!(status, MessageStatus::Sent | MessageStatus::Delivered)
}

impl Store<'_> {
    /// `id`, sent to `peer`, was read: it and every earlier message to `peer` that reached it.
    /// Newest first, stopping at the first earlier one already read. `None` if `id` is not here.
    pub(crate) async fn read_through(
        &self,
        peer: u64,
        id: &str,
    ) -> KvResult<Option<Vec<ConversationMessage>>> {
        let Some(metadata) = self.load_metadata(peer).await? else {
            return Ok(None);
        };
        let mut found = false;
        let mut read = Vec::new();
        for number in (0..=metadata.latest_page).rev() {
            let Some(mut page) = self.load_page(peer, number).await? else {
                continue;
            };
            let mut touched = false;
            let mut done = false;
            for m in page.messages.iter_mut().rev() {
                found = found || m.id == id;
                if !found || m.sender_cid == peer {
                    continue;
                }
                if m.status == MessageStatus::Read && m.id != id {
                    done = true;
                    break;
                }
                if reached_the_peer(m.status) {
                    m.status = MessageStatus::Read;
                    m.error = None;
                    read.push(m.clone());
                    touched = true;
                }
            }
            if touched {
                self.save_page(&page).await?;
            }
            if done {
                break;
            }
        }
        Ok(found.then_some(read))
    }

    /// The newest message from `peer` this account has read: what a read receipt said last.
    pub(crate) async fn last_read_from(&self, peer: u64) -> KvResult<Option<String>> {
        let Some(metadata) = self.load_metadata(peer).await? else {
            return Ok(None);
        };
        for number in (0..=metadata.latest_page).rev() {
            if let Some(page) = self.load_page(peer, number).await? {
                let newest = page
                    .messages
                    .iter()
                    .rev()
                    .find(|m| m.sender_cid == peer && m.status == MessageStatus::Read);
                if let Some(m) = newest {
                    return Ok(Some(m.id.clone()));
                }
            }
        }
        Ok(None)
    }
}
