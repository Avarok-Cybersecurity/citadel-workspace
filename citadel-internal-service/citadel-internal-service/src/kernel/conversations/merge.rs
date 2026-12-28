//! Two agents' records of one conversation brought together. Pure: what is merged, and which
//! pages that changes; storing it is store_merge.rs.
//!
//! A message is one by its id, at whichever agent. Of two copies the one further along wins in
//! each respect by itself: delivery, the last edit, each person's reaction, a file's transfer.
//! What either agent deleted or cleared is gone from both. Merging the same records again changes
//! nothing, which is what lets a move that was cut short start over.

use super::changes::{cleared, Changes};
use super::reactions;
use super::store::{status_advances, MESSAGES_PER_PAGE};
use super::store_rules::empty_page;
use citadel_internal_service_types::{
    ConversationMessage, ConversationMetadata, ConversationPage, MessageStatus, PageTimestamps,
    TransferState,
};
use std::collections::{BTreeSet, HashMap};

/// One agent's records of a conversation.
#[derive(Debug, Clone, PartialEq, Default)]
pub(crate) struct Records {
    pub metadata: Option<ConversationMetadata>,
    pub changes: Changes,
    /// By number, from 0, none missing.
    pub pages: Vec<ConversationPage>,
}

fn transfer_rank(m: &ConversationMessage) -> u8 {
    match m.transfer_state {
        None => 0,
        Some(TransferState::Pending) => 1,
        Some(TransferState::Uploading) => 2,
        Some(TransferState::Staged) => 3,
        Some(TransferState::Transferring) => 4,
        Some(_) => 5,
    }
}

/// `mine` brought up to whatever `theirs` is further along in.
pub(crate) fn newest_of(
    mine: &ConversationMessage,
    theirs: &ConversationMessage,
) -> ConversationMessage {
    let mut m = mine.clone();
    let failed_before_sent =
        m.status == MessageStatus::Failed && theirs.status == MessageStatus::Pending;
    if status_advances(m.status, theirs.status) && !failed_before_sent {
        m.status = theirs.status;
        m.error = theirs.error.clone();
    }
    if theirs.edited_at > m.edited_at {
        m.content = theirs.content.clone();
        m.edited_at = theirs.edited_at;
    }
    for reaction in theirs.reactions.iter().flatten() {
        if let Some(list) = reactions::fold(m.reactions.as_deref(), reaction) {
            m.reactions = Some(list);
        }
    }
    if transfer_rank(theirs) > transfer_rank(&m) {
        m.transfer_state = theirs.transfer_state;
        m.transfer_progress = theirs.transfer_progress;
    }
    m.virtual_path = m.virtual_path.or_else(|| theirs.virtual_path.clone());
    m.file_thumbnail = m.file_thumbnail.or_else(|| theirs.file_thumbnail.clone());
    m.held_by_server = m.held_by_server.or(theirs.held_by_server);
    m
}

fn unread(m: &ConversationMessage, own: u64) -> bool {
    m.sender_cid != own && m.status == MessageStatus::Delivered
}

/// `theirs` merged into `mine`, and the numbers of the pages that changed.
pub(crate) fn merge(
    own: u64,
    peer: u64,
    mut mine: Records,
    theirs: Records,
    now: f64,
) -> (Records, BTreeSet<u32>) {
    let had = mine.metadata.clone();
    let mut changed = BTreeSet::new();
    let mut unread_now = had.as_ref().map_or(0.0, |m| m.unread_count);
    let mut coming: HashMap<String, ConversationMessage> = HashMap::new();
    // A clear reaches the other agent's copies; its own were cleared as it was made.
    let (here, there) = (mine.changes.cleared_at, theirs.changes.cleared_at);
    let mut changes = std::mem::take(&mut mine.changes).with(theirs.changes);
    for message in theirs.pages.into_iter().flat_map(|page| page.messages) {
        if cleared(&message, here) {
            changes.keep_cleared(message.id);
        } else {
            let _same_id = coming.insert(message.id.clone(), message);
        }
    }

    for page in &mut mine.pages {
        let number = page.page_number;
        page.messages.retain_mut(|m| {
            let before = unread(m, own);
            let mut merged = match coming.remove(&m.id) {
                Some(theirs) => newest_of(m, &theirs),
                None => m.clone(),
            };
            let gone = cleared(m, there);
            if gone {
                changes.keep_cleared(m.id.clone());
            }
            let stays = !gone && changes.settle(&mut merged);
            if !stays || merged != *m {
                changed.insert(number);
            }
            *m = merged;
            if before && (!stays || !unread(m, own)) {
                unread_now = (unread_now - 1.0).max(0.0);
            }
            stays
        });
    }

    let mut new: Vec<ConversationMessage> = coming
        .into_values()
        .filter_map(|mut m| changes.settle(&mut m).then_some(m))
        .collect();
    new.sort_by(order);
    let new_unread = new.iter().filter(|m| unread(m, own)).count() as f64;
    unread_now += new_unread.min(theirs.metadata.as_ref().map_or(0.0, |m| m.unread_count));
    place_all(peer, &mut mine.pages, new, &mut changed);
    for page in &mut mine.pages {
        if changed.contains(&page.page_number) {
            page.page_timestamps = bounds(&page.messages);
        }
    }

    changes.drop_waiting_for_deleted();
    let metadata = counted(
        own,
        peer,
        had,
        theirs.metadata,
        &mine.pages,
        unread_now,
        now,
    );
    let pages = if metadata.is_some() {
        mine.pages
    } else {
        Vec::new()
    };
    let merged = Records {
        metadata,
        changes,
        pages,
    };
    (merged, changed)
}

fn order(a: &ConversationMessage, b: &ConversationMessage) -> std::cmp::Ordering {
    (a.timestamp.total_cmp(&b.timestamp))
        .then(a.index.total_cmp(&b.index))
        .then_with(|| a.id.cmp(&b.id))
}

/// Puts `new` in time order among `pages`: from the first page that has anything later, the pages
/// are filled again; those before it are left as they are.
fn place_all(
    peer: u64,
    pages: &mut Vec<ConversationPage>,
    new: Vec<ConversationMessage>,
    changed: &mut BTreeSet<u32>,
) {
    let Some(first) = new.first() else { return };
    let later = |page: &ConversationPage| {
        let last = page.messages.last();
        last.is_some_and(|m| m.timestamp > first.timestamp)
    };
    let from = pages.iter().position(later);
    let from = from.unwrap_or(pages.len().saturating_sub(1));
    let tail = pages.split_off(from.min(pages.len()));
    let mut messages: Vec<ConversationMessage> =
        tail.into_iter().flat_map(|page| page.messages).collect();
    messages.extend(new);
    messages.sort_by(order);
    for filled in messages.chunks(MESSAGES_PER_PAGE) {
        let number = pages.len() as u32;
        let mut page = empty_page(peer, number, 0.0);
        page.messages = filled.to_vec();
        pages.push(page);
        changed.insert(number);
    }
}

fn bounds(messages: &[ConversationMessage]) -> PageTimestamps {
    PageTimestamps {
        min_timestamp: messages.first().map_or(0.0, |m| m.timestamp),
        max_timestamp: messages.last().map_or(0.0, |m| m.timestamp),
    }
}

/// The metadata of `pages`; none when neither agent had any, or nothing is left.
fn counted(
    own: u64,
    peer: u64,
    mine: Option<ConversationMetadata>,
    theirs: Option<ConversationMetadata>,
    pages: &[ConversationPage],
    unread_count: f64,
    now: f64,
) -> Option<ConversationMetadata> {
    let from = mine.as_ref().or(theirs.as_ref())?;
    let mut count = 0.0;
    let (mut oldest, mut newest) = (f64::INFINITY, f64::NEG_INFINITY);
    let mut index: f64 = from.last_message_index;
    for m in pages.iter().flat_map(|page| &page.messages) {
        count += 1.0;
        oldest = oldest.min(m.timestamp);
        newest = newest.max(m.timestamp);
        index = index.max(m.index);
    }
    if count == 0.0 {
        return None;
    }
    let theirs_index = theirs.as_ref().map_or(0.0, |m| m.last_message_index);
    let name = from.peer_username.clone();
    let counted = ConversationMetadata {
        peer_cid: peer,
        owner_cid: own,
        peer_username: name.or_else(|| theirs.as_ref().and_then(|m| m.peer_username.clone())),
        total_message_count: count,
        oldest_message_timestamp: oldest,
        newest_message_timestamp: newest,
        latest_page: pages.len().saturating_sub(1) as u32,
        messages_per_page: MESSAGES_PER_PAGE as u32,
        unread_count,
        last_message_index: index.max(theirs_index),
        last_updated: from.last_updated,
    };
    match mine {
        Some(mine) if mine == counted => Some(mine),
        _ => Some(ConversationMetadata {
            last_updated: now,
            ..counted
        }),
    }
}

#[cfg(test)]
#[path = "merge_tests.rs"]
mod tests;
