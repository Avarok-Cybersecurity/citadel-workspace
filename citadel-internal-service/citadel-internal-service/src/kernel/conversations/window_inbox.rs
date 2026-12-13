//! Frames only a window can act on, kept while no window is attached to the account.
//!
//! A P2P command the conversation store cannot take itself (a file transfer, a document chat's
//! sync, a RE-VFS operation, anything unknown) belongs to a window. Refused with no window
//! attached, it was left to ILM, and ILM delivers each peer's frames in order: every later frame
//! from that peer waited behind it, chat messages included, and the sender saw "Not delivered
//! yet" for as long as the account had no window open. Kept here instead, ILM acknowledges it
//! and goes on; the first window that attaches gets what waited, in arrival order.
//!
//! The records are the account's own values (`ConversationIo::account_kv`), under `agent:` keys
//! no window may name (requests/local_db), so they move with the account between this computer's
//! agents exactly as ILM's queue of the same frames did. Bounded per peer and per account, in
//! size and age; what does not fit is let go oldest first, and each one is logged.
//!
//! Index and limits are pure; `load`/`write` are the only I/O.

use super::kv::{ConversationKv, KvResult, Written};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

pub(crate) const INDEX_KEY: &str = "agent:window_inbox:index";

pub(crate) fn frame_key(seq: u64) -> String {
    format!("agent:window_inbox:{seq}")
}

/// How much may wait for a window.
#[derive(Debug, Clone, Copy)]
pub(crate) struct InboxLimits {
    pub per_peer_bytes: u64,
    pub per_peer_frames: usize,
    pub per_account_bytes: u64,
    pub max_age_ms: u64,
}

/// A file's chunks are the largest frames: a few MiB per peer holds a small file whole, and a
/// week covers a desktop agent left running over a holiday without a browser open.
pub(crate) const WINDOW_INBOX_LIMITS: InboxLimits = InboxLimits {
    per_peer_bytes: 4 * 1024 * 1024,
    per_peer_frames: 1024,
    per_account_bytes: 16 * 1024 * 1024,
    max_age_ms: 7 * 24 * 60 * 60 * 1000,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct Entry {
    pub seq: u64,
    pub peer: u64,
    pub bytes: u64,
    pub at_ms: u64,
}

/// What waits, in arrival order, and the number the next frame is kept under.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct Index {
    pub next_seq: u64,
    pub entries: Vec<Entry>,
}

/// Why a frame was let go without reaching a window.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum LetGo {
    Expired,
    PeerBytes,
    PeerFrames,
    AccountBytes,
    /// Larger on its own than a peer may keep: never kept.
    TooLarge,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Evicted {
    pub entry: Entry,
    pub why: LetGo,
}

/// One kept frame: what the window is handed, as the agent's read stream handed it.
#[derive(Serialize, Deserialize)]
pub(crate) struct Kept {
    pub request_id: Option<Uuid>,
    pub message: Vec<u8>,
}

impl Index {
    /// Lets go of every frame older than the limit.
    pub(crate) fn expire(&mut self, now_ms: u64, limits: &InboxLimits) -> Vec<Evicted> {
        let (old, kept): (Vec<Entry>, Vec<Entry>) = self
            .entries
            .iter()
            .partition(|e| now_ms.saturating_sub(e.at_ms) > limits.max_age_ms);
        self.entries = kept;
        old.into_iter()
            .map(|entry| Evicted {
                entry,
                why: LetGo::Expired,
            })
            .collect()
    }

    /// Adds a frame of `bytes` from `peer`, letting go of the oldest frames that no longer fit.
    /// `Err` when the frame alone is over a limit: it is not kept, and nothing else is let go.
    pub(crate) fn admit(
        &mut self,
        peer: u64,
        bytes: u64,
        now_ms: u64,
        limits: &InboxLimits,
    ) -> Result<(u64, Vec<Evicted>), LetGo> {
        if bytes > limits.per_peer_bytes || bytes > limits.per_account_bytes {
            return Err(LetGo::TooLarge);
        }
        let mut evicted = Vec::new();
        let mut evict_oldest = |entries: &mut Vec<Entry>, of_peer: Option<u64>, why: LetGo| {
            let at = entries
                .iter()
                .position(|e| of_peer.is_none_or(|p| e.peer == p));
            if let Some(at) = at {
                evicted.push(Evicted {
                    entry: entries.remove(at),
                    why,
                });
            }
        };
        while self.peer_bytes(peer) + bytes > limits.per_peer_bytes {
            evict_oldest(&mut self.entries, Some(peer), LetGo::PeerBytes);
        }
        while self.peer_frames(peer) + 1 > limits.per_peer_frames {
            evict_oldest(&mut self.entries, Some(peer), LetGo::PeerFrames);
        }
        while self.total_bytes() + bytes > limits.per_account_bytes {
            evict_oldest(&mut self.entries, None, LetGo::AccountBytes);
        }
        let seq = self.next_seq;
        self.next_seq += 1;
        self.entries.push(Entry {
            seq,
            peer,
            bytes,
            at_ms: now_ms,
        });
        Ok((seq, evicted))
    }

    fn peer_bytes(&self, peer: u64) -> u64 {
        self.entries
            .iter()
            .filter(|e| e.peer == peer)
            .map(|e| e.bytes)
            .sum()
    }

    fn peer_frames(&self, peer: u64) -> usize {
        self.entries.iter().filter(|e| e.peer == peer).count()
    }

    fn total_bytes(&self) -> u64 {
        self.entries.iter().map(|e| e.bytes).sum()
    }
}

fn encode<T: Serialize>(what: &str, value: &T) -> KvResult<Vec<u8>> {
    bincode2::serialize(value).map_err(|e| format!("encoding the window inbox's {what}: {e}"))
}

pub(crate) async fn load_index(kv: &dyn ConversationKv) -> KvResult<Index> {
    match kv.get(INDEX_KEY).await? {
        Some(bytes) => bincode2::deserialize(&bytes)
            .map_err(|e| format!("reading the window inbox's index: {e}")),
        None => Ok(Index::default()),
    }
}

pub(crate) async fn load_frame(kv: &dyn ConversationKv, seq: u64) -> KvResult<Option<Kept>> {
    match kv.get(&frame_key(seq)).await? {
        Some(bytes) => bincode2::deserialize(&bytes)
            .map(Some)
            .map_err(|e| format!("reading the window inbox's frame {seq}: {e}")),
        None => Ok(None),
    }
}

/// Writes `index`, with `added` stored before it and the frames of `removed` deleted before it.
/// Cut short, the index read next still names every frame it did; one it names and no longer
/// finds is reported and stepped over, and a frame stored under a number the index never took
/// is overwritten by the next one kept, so no record is left behind.
pub(crate) async fn write(
    kv: &dyn ConversationKv,
    index: &Index,
    added: Option<(u64, &Kept)>,
    removed: &[u64],
) -> KvResult<()> {
    let mut changes: Vec<Written> = Vec::new();
    if let Some((seq, kept)) = added {
        changes.push((frame_key(seq), Some(encode("frame", kept)?)));
    }
    changes.extend(removed.iter().map(|seq| (frame_key(*seq), None)));
    let index_value = match index.entries.is_empty() {
        true => None,
        false => Some(encode("index", index)?),
    };
    changes.push((INDEX_KEY.to_string(), index_value));
    kv.change(changes).await
}

#[cfg(test)]
#[path = "window_inbox_tests.rs"]
mod tests;
