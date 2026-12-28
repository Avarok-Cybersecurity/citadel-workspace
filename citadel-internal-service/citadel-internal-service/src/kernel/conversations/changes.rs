//! What a conversation must remember beside its messages: what was deleted, and what came for a
//! message this agent does not hold.
//!
//! The agents of one computer -- the one inside a page and the installed one -- take turns, and a
//! conversation's messages may be with either until they are brought together
//! (kernel/kept_messages). Meanwhile a peer edits, deletes, reacts to or acknowledges a message
//! the other agent has: that is kept here and applied when the message is. And a message deleted
//! at one agent may still have an older copy at the other, which must not bring it back.

use super::kv::KvResult;
use super::reactions;
use super::store::{scoped, status_advances, Store};
use citadel_internal_service_types::{ConversationMessage, MessagePatch, Reaction};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

/// Changes for messages never seen here, at most: a peer can send any number of them.
const MAX_WAITING: usize = 500;
/// And at most this much edited text among them.
const MAX_WAITING_TEXT: usize = 1024 * 1024;
/// The longest id, in bytes, kept of a cleared message. A peer writes the ids of what it sends, at
/// any length, and the list is kept for good. Citadel's own are UUIDs, at most with a word before.
const LONGEST_KEPT_ID: usize = 64;

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(default)]
pub(crate) struct Changes {
    /// When the account last cleared the conversation: a copy stored by then is cleared too.
    pub cleared_at: Option<f64>,
    /// Messages deleted, one by one or with the whole conversation, by id: one that comes again
    /// is not stored.
    pub deleted: BTreeSet<String>,
    /// In the order they came.
    pub waiting: Vec<Waiting>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub(crate) struct Waiting {
    pub id: String,
    pub change: ChangeTo,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub(crate) enum ChangeTo {
    /// Only its sender deletes or edits a message, and who that is shows once it is here.
    Delete {
        by: u64,
    },
    Edit {
        by: u64,
        contents: String,
        edited_at: f64,
    },
    React(Reaction),
    Patch(MessagePatch),
}

/// Whether the copy `m` at one agent was in what the other cleared at `cleared_at`.
pub(crate) fn cleared(m: &ConversationMessage, cleared_at: Option<f64>) -> bool {
    cleared_at.is_some_and(|at| m.stored_at.unwrap_or(m.timestamp) <= at)
}

impl ChangeTo {
    fn text(&self) -> usize {
        match self {
            ChangeTo::Edit { contents, .. } => contents.len(),
            _ => 0,
        }
    }
}

/// Applies a window's or a receipt's `patch`: the status on the ladder, the rest as given.
pub(crate) fn patched(m: &mut ConversationMessage, patch: &MessagePatch) -> bool {
    let mut changed = false;
    if let Some(status) = patch.status {
        if status_advances(m.status, status) {
            m.status = status;
            m.error = patch.error.clone();
            changed = true;
        }
    }
    macro_rules! set {
        ($field:ident) => {
            if patch.$field.is_some() && patch.$field != m.$field {
                m.$field = patch.$field.clone();
                changed = true;
            }
        };
    }
    set!(transfer_state);
    set!(transfer_progress);
    set!(virtual_path);
    set!(file_thumbnail);
    changed
}

impl Changes {
    /// Keeps `change` for the message `id`, which is not here. False when there is nothing to
    /// keep it for.
    pub(crate) fn keep(&mut self, id: &str, change: ChangeTo) -> bool {
        let id = id.to_string();
        let waiting = Waiting { id, change };
        if self.deleted.contains(&waiting.id) || self.waiting.contains(&waiting) {
            return false;
        }
        self.waiting.push(waiting);
        let mut text: usize = self.waiting.iter().map(|w| w.change.text()).sum();
        while self.waiting.len() > MAX_WAITING || text > MAX_WAITING_TEXT {
            text -= self.waiting.remove(0).change.text();
        }
        true
    }

    /// Applies to `m`, which is here now, all that waited for it. False when `m` is deleted.
    pub(crate) fn settle(&mut self, m: &mut ConversationMessage) -> bool {
        if self.deleted.contains(&m.id) {
            return false;
        }
        if !self.waiting.iter().any(|w| w.id == m.id) {
            return true;
        }
        let (mine, rest) = std::mem::take(&mut self.waiting)
            .into_iter()
            .partition(|w| w.id == m.id);
        self.waiting = rest;
        let mine: Vec<Waiting> = mine;
        for waiting in mine {
            match waiting.change {
                ChangeTo::Delete { by } if by == m.sender_cid => {
                    self.deleted.insert(waiting.id);
                    return false;
                }
                ChangeTo::Edit {
                    by,
                    contents,
                    edited_at,
                } if by == m.sender_cid && m.edited_at.is_none_or(|at| at < edited_at) => {
                    m.content = contents;
                    m.edited_at = Some(edited_at);
                }
                ChangeTo::React(reaction) => {
                    if let Some(list) = reactions::fold(m.reactions.as_deref(), &reaction) {
                        m.reactions = Some(list);
                    }
                }
                ChangeTo::Patch(patch) => {
                    let _changed = patched(m, &patch);
                }
                // By someone who may not, or older than what is here.
                ChangeTo::Delete { .. } | ChangeTo::Edit { .. } => {}
            }
        }
        true
    }

    /// Both agents' records as one.
    pub(crate) fn with(mut self, other: Changes) -> Changes {
        self.cleared_at = match (self.cleared_at, other.cleared_at) {
            (Some(a), Some(b)) => Some(a.max(b)),
            (a, b) => a.or(b),
        };
        self.deleted.extend(other.deleted);
        for waiting in other.waiting {
            let _kept = self.keep(&waiting.id, waiting.change);
        }
        self.drop_waiting_for_deleted();
        self
    }

    /// Keeps the id of a message cleared with its conversation.
    pub(crate) fn keep_cleared(&mut self, id: String) {
        if id.len() <= LONGEST_KEPT_ID {
            self.deleted.insert(id);
        }
    }

    /// Leaves out the message text and files among `waiting`: after a clear none stays here. What
    /// is left says that a message was deleted, reacted to, or how far its delivery got.
    pub(crate) fn drop_waiting_contents(&mut self) {
        (self.waiting).retain(|w| !matches!(w.change, ChangeTo::Edit { .. }));
        for waiting in &mut self.waiting {
            if let ChangeTo::Patch(patch) = &mut waiting.change {
                patch.virtual_path = None;
                patch.file_thumbnail = None;
            }
        }
    }

    pub(crate) fn drop_waiting_for_deleted(&mut self) {
        let deleted = &self.deleted;
        self.waiting.retain(|w| !deleted.contains(&w.id));
    }
}

impl Store<'_> {
    pub(crate) fn changes_key(&self, peer: u64) -> String {
        format!("{}_{CHANGES}", scoped(self.own, peer))
    }

    pub(crate) async fn load_changes(&self, peer: u64) -> KvResult<Changes> {
        match self.kv.get(&self.changes_key(peer)).await? {
            Some(bytes) => decode(&bytes),
            None => Ok(Changes::default()),
        }
    }

    /// Keeps `change` if the message `id` is not here. The caller asks when applying it found
    /// nothing to do: the message may also be here already changed, or just refused it.
    pub(crate) async fn keep_if_elsewhere(
        &self,
        peer: u64,
        id: &str,
        change: ChangeTo,
    ) -> KvResult<()> {
        if self.find(peer, id).await?.is_some() {
            return Ok(());
        }
        let mut changes = self.load_changes(peer).await?;
        if changes.keep(id, change) {
            let key = self.changes_key(peer);
            self.kv.set(&key, encode(&changes)?).await?;
        }
        Ok(())
    }
}

/// What the record is called within its conversation, beside `metadata` and the page numbers.
pub(crate) const CHANGES: &str = "changes";

pub(crate) fn encode(changes: &Changes) -> KvResult<Vec<u8>> {
    serde_json::to_vec(changes).map_err(|e| e.to_string())
}

pub(crate) fn decode(bytes: &[u8]) -> KvResult<Changes> {
    serde_json::from_slice(bytes).map_err(|e| e.to_string())
}
