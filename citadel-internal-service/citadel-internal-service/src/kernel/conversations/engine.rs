//! The single writer: one lock per conversation, one event sequence per account.

use super::io::ConversationIo;
use super::kv::KvResult;
use super::store::{Appended, Store};
use citadel_internal_service_types::{
    AccountPreferences, ConversationEvent, ConversationEventKind, ConversationMessage,
    ConversationMetadata, InternalServiceResponse,
};
use citadel_sdk::logging::warn;
use parking_lot::Mutex;
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::OwnedMutexGuard;
use uuid::Uuid;

/// How much of a message an event carries for a notification to show.
const PREVIEW_CHARS: usize = 100;

/// One lock per (account, peer) conversation.
type ConversationLocks = Mutex<HashMap<(u64, u64), Arc<tokio::sync::Mutex<()>>>>;

#[derive(Default)]
pub(crate) struct Engine {
    locks: ConversationLocks,
    seq: Mutex<HashMap<u64, u64>>,
    /// One note (history_note.rs) is written at a time.
    pub(super) noting: tokio::sync::Mutex<()>,
    /// Each account's look-over, which removing its conversations stops first.
    pub(crate) look_overs: super::look_overs::LookOvers,
    /// One account's frames for a window are kept or handed out at a time (for_a_window.rs).
    pub(super) inbox: tokio::sync::Mutex<()>,
    /// The accounts known to have nothing waiting for a window, so a frame for one is handed
    /// straight to its windows without reading the records first.
    pub(super) inbox_empty: Mutex<std::collections::HashSet<u64>>,
}

/// What one event says, before the engine numbers and addresses it.
pub(crate) struct Change {
    pub kind: ConversationEventKind,
    pub message: Option<ConversationMessage>,
    pub message_id: Option<String>,
    pub metadata: Option<ConversationMetadata>,
    /// The request that caused it, for the window that asked (its send's bubble).
    pub request_id: Option<Uuid>,
}

impl Change {
    pub(crate) fn appended(stored: Appended) -> Self {
        Self {
            metadata: Some(stored.metadata),
            ..Self::message(ConversationEventKind::Appended, stored.message)
        }
    }

    /// A change of the whole conversation.
    pub(crate) fn whole(kind: ConversationEventKind) -> Self {
        Self {
            kind,
            message: None,
            message_id: None,
            metadata: None,
            request_id: None,
        }
    }

    pub(crate) fn message(kind: ConversationEventKind, message: ConversationMessage) -> Self {
        Self {
            kind,
            message_id: Some(message.id.clone()),
            message: Some(message),
            metadata: None,
            request_id: None,
        }
    }
}

/// Whether the conversation has someone at the other end. An account's conversation with
/// itself (the scratchpad, `peer == cid`) does not: it is stored like any other and never sent.
pub(crate) fn has_peer(cid: u64, peer: u64) -> bool {
    cid != peer
}

/// Every P2P command the conversation store sends goes through here: to the peer, or, in the
/// scratchpad, nowhere -- the account has no channel to itself, and its notes stay on this agent.
pub(crate) async fn to_peer(
    io: &dyn ConversationIo,
    cid: u64,
    peer: u64,
    bytes: Vec<u8>,
) -> Result<(), String> {
    if !has_peer(cid, peer) {
        return Ok(());
    }
    io.send_p2p(cid, peer, bytes).await
}

/// `to_peer` on the live link only (`ConversationIo::send_plain`): receipts and the readiness answer.
pub(crate) async fn to_peer_plain(
    io: &dyn ConversationIo,
    cid: u64,
    peer: u64,
    bytes: Vec<u8>,
) -> Result<(), String> {
    if !has_peer(cid, peer) {
        return Ok(());
    }
    io.send_plain(cid, peer, bytes).await
}

pub(crate) fn store<'a>(io: &'a dyn ConversationIo, cid: u64) -> Store<'a> {
    Store {
        kv: io.kv(),
        own: cid,
    }
}

impl Engine {
    /// Held across a whole read-modify-write of one conversation, by every
    /// path that writes it: requests from any window and arriving messages.
    pub(crate) async fn lock(&self, cid: u64, peer: u64) -> OwnedMutexGuard<()> {
        let lock = self.locks.lock().entry((cid, peer)).or_default().clone();
        lock.lock_owned().await
    }

    /// Every conversation lock of `cid`, once each write holding or awaiting one has finished.
    pub(super) async fn hold_every(&self, cid: u64) -> Vec<OwnedMutexGuard<()>> {
        let locks: Vec<_> = self
            .locks
            .lock()
            .iter()
            .filter(|((owner, _), _)| *owner == cid)
            .map(|(_, lock)| lock.clone())
            .collect();
        let mut held = Vec::with_capacity(locks.len());
        for lock in locks {
            held.push(lock.lock_owned().await);
        }
        held
    }

    /// Tell every window of `cid` what changed in its conversation with `peer`.
    pub(crate) async fn announce(
        &self,
        io: &dyn ConversationIo,
        cid: u64,
        peer: u64,
        change: Change,
    ) {
        let metadata = match change.metadata {
            Some(m) => Some(m),
            None => store(io, cid).load_metadata(peer).await.ok().flatten(),
        };
        // Its first message, or perhaps its last one gone: whose messages are here changed.
        if metadata
            .as_ref()
            .is_none_or(|m| m.total_message_count <= 1.0)
        {
            if let Err(e) = self.note_history(io, cid).await {
                warn!(target: "citadel", "[CONVERSATIONS] {cid}: whose messages are kept here was not noted: {e}");
            }
        }
        let seq = {
            let mut seq = self.seq.lock();
            let next = seq.entry(cid).or_insert(0);
            *next += 1;
            *next
        };
        let preview = match (&change.kind, &change.message) {
            (ConversationEventKind::Appended, Some(m)) => {
                m.content.chars().take(PREVIEW_CHARS).collect()
            }
            _ => String::new(),
        };
        let event = ConversationEvent {
            cid,
            peer_cid: peer,
            seq,
            kind: change.kind,
            message: change.message,
            message_id: change.message_id,
            peer_username: metadata.as_ref().and_then(|m| m.peer_username.clone()),
            metadata,
            account_username: io.account_username(cid),
            preview,
            request_id: change.request_id,
        };
        io.publish(
            cid,
            InternalServiceResponse::ConversationEvent(Box::new(event)),
        );
        io.rows_changed();
    }
}

/// Where the account `cid`'s preferences are kept.
pub(crate) fn preferences_key(cid: u64) -> String {
    format!("agent_account_preferences_{cid}")
}

/// The account's preferences, or the web UI's defaults if it never pushed any.
pub(crate) async fn preferences(io: &dyn ConversationIo, cid: u64) -> KvResult<AccountPreferences> {
    match io.kv().get(&preferences_key(cid)).await? {
        Some(bytes) => serde_json::from_slice(&bytes).map_err(|e| e.to_string()),
        None => Ok(AccountPreferences::UI_DEFAULTS),
    }
}

pub(crate) async fn save_preferences(
    io: &dyn ConversationIo,
    cid: u64,
    preferences: &AccountPreferences,
) -> KvResult<()> {
    let bytes = serde_json::to_vec(preferences).map_err(|e| e.to_string())?;
    io.kv().set(&preferences_key(cid), bytes).await
}
