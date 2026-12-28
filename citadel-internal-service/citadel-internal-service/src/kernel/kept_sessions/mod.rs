//! Sessions the in-page agent keeps across a reload (docs/IN-PAGE-AGENT.md, "Storage").
//!
//! The installed agent is one long-lived process: a session lives in its memory, and so does the
//! resume credential that brings it back after a dropped link (kernel/resume). The in-page agent
//! is a Worker, and a reload, a closed tab or a killed PWA ends it. So that the page reopens
//! signed in, it keeps each full session that holds a resume credential on a shelf in the
//! browser's own storage, and at start signs each one in again with its credential: no password,
//! and the same Connection a user's sign-in records (requests/connect_install.rs).
//!
//! The shelf follows the session map, never the other way round: a session recorded with a
//! credential is put on it (`keep_session`), and a session that ends (logout, deregistration, a
//! reconnect given up) is taken off (`forget_kept_session`, from `prune_cid_scoped_state`). One
//! writer applies those in the order they were asked, so a sign-in that replaces a stale
//! session cannot be overtaken by the stale one's removal.
//!
//! A service that is given no shelf keeps nothing, which is the installed agent: its resume
//! credentials stay in memory only, as kernel/resume describes.

pub(crate) mod record;
mod restore;

use crate::kernel::CitadelWorkspaceService;
use async_trait::async_trait;
use citadel_sdk::logging::warn;
use citadel_sdk::prelude::Ratchet;
use parking_lot::Mutex;
use std::collections::BTreeMap;
use std::sync::Arc;
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};
use zeroize::Zeroizing;

/// Where kept sessions are stored, one record per account.
#[async_trait]
pub trait SessionShelf: Send + Sync + 'static {
    /// Every kept record, by account.
    async fn load_all(&self) -> Result<Vec<(u64, Zeroizing<Vec<u8>>)>, String>;
    async fn put(&self, cid: u64, record: Zeroizing<Vec<u8>>) -> Result<(), String>;
    async fn remove(&self, cid: u64) -> Result<(), String>;
}

/// A shelf in memory: the record outlives nothing, which is what a test of the bookkeeping needs.
#[derive(Default)]
pub struct MemoryShelf(Mutex<BTreeMap<u64, Zeroizing<Vec<u8>>>>);

#[async_trait]
impl SessionShelf for MemoryShelf {
    async fn load_all(&self) -> Result<Vec<(u64, Zeroizing<Vec<u8>>)>, String> {
        Ok(self.0.lock().iter().map(|(c, r)| (*c, r.clone())).collect())
    }
    async fn put(&self, cid: u64, record: Zeroizing<Vec<u8>>) -> Result<(), String> {
        let _previous = self.0.lock().insert(cid, record);
        Ok(())
    }
    async fn remove(&self, cid: u64) -> Result<(), String> {
        let _previous = self.0.lock().remove(&cid);
        Ok(())
    }
}

/// The sessions that ended in this process (signed out, deregistered, a reconnect or restore
/// given up, the account removed). A handover export tells a kept session that is gone from
/// one lost with a restart by this: only these are removals (kernel/handover/manifest.rs).
#[derive(Default, Clone)]
pub(crate) struct EndedSessions(Arc<Mutex<std::collections::BTreeSet<u64>>>);

impl EndedSessions {
    pub(crate) fn end(&self, cid: u64) {
        let _new = self.0.lock().insert(cid);
    }

    pub(crate) fn ended(&self, cid: u64) -> bool {
        self.0.lock().contains(&cid)
    }
}

enum Change {
    Put(u64, Zeroizing<Vec<u8>>),
    Remove(u64),
}

/// The shelf and its single writer.
pub(crate) struct KeptSessions {
    pub(crate) shelf: Arc<dyn SessionShelf>,
    changes: UnboundedSender<Change>,
}

impl KeptSessions {
    /// Starts the writer: call from inside the runtime the service runs on.
    fn start(shelf: Arc<dyn SessionShelf>) -> Self {
        let (changes, pending) = unbounded_channel();
        drop(crate::rt::spawn(write_in_order(shelf.clone(), pending)));
        Self { shelf, changes }
    }

    fn change(&self, change: Change) {
        if self.changes.send(change).is_err() {
            warn!(target: "citadel", "[Kept sessions] the writer has stopped; a change was not kept");
        }
    }
}

async fn write_in_order(shelf: Arc<dyn SessionShelf>, mut pending: UnboundedReceiver<Change>) {
    while let Some(change) = pending.recv().await {
        let (cid, done) = match change {
            Change::Put(cid, record) => (cid, shelf.put(cid, record).await),
            Change::Remove(cid) => (cid, shelf.remove(cid).await),
        };
        if let Err(err) = done {
            warn!(target: "citadel", "[Kept sessions] {cid}: the shelf refused a change: {err}");
        }
    }
}

impl<T, R: Ratchet> CitadelWorkspaceService<T, R> {
    /// Keep each full session that holds a resume credential on `shelf`, and sign them in again
    /// when the service starts. The in-page agent's binary gives one; nothing else does.
    pub fn with_kept_sessions(mut self, shelf: Arc<dyn SessionShelf>) -> Self {
        self.kept_sessions = Some(Arc::new(KeptSessions::start(shelf)));
        self
    }

    /// Bring `cid`'s kept record in line with its session as it now stands: kept while it
    /// holds a resume credential, taken off when it does not (or has ended).
    pub(crate) fn keep_session(&self, cid: u64) {
        let Some(kept) = &self.kept_sessions else {
            return;
        };
        let record = {
            let map = self.server_connection_map.read();
            map.get(&cid).and_then(|conn| {
                let full = conn.sign_in.scope == citadel_sdk::prelude::SessionScope::Full;
                let held = conn.attach_tokens.held_hashes();
                full.then(|| record::record(cid, &conn.username, &conn.reconnect, held))
                    .flatten()
            })
        };
        kept.change(match record {
            Some(record) => Change::Put(cid, record),
            None => Change::Remove(cid),
        });
    }

    /// `cid`'s session is gone only because this process restarted: it was held in memory alone
    /// (no shelf), and did not end here. With a shelf, the shelf says what is kept, and a session
    /// that is not on it was removed.
    pub(crate) fn lost_with_a_restart(&self, cid: u64) -> bool {
        self.kept_sessions.is_none() && !self.ended_sessions.ended(cid)
    }

    /// `cid`'s session has ended: nothing of it is signed in at the next start.
    pub(crate) fn forget_kept_session(&self, cid: u64) {
        self.ended_sessions.end(cid);
        if let Some(kept) = &self.kept_sessions {
            kept.change(Change::Remove(cid));
        }
    }
}

pub(crate) use restore::{restore_handed_over, restore_kept_sessions};

#[cfg(test)]
mod tests;
