//! A chat file this session accepted, made readable into the page, and kept readable.
//!
//! The SDK saves an accepted FileTransfer to the agent's disk, under its original name, and
//! the page learns only the path (ReceptionBeginning). With nothing recording it,
//! `ReadPulledFileChunk` refused it, so a click on a received file could only show that path
//! in the agent's hidden data directory, never hand the browser the file.
//!
//! On completion the file is recorded twice: in the session's own table
//! (`Connection::received_reads`, which RE-VFS pulls never evict and which does not expire),
//! and in the account's store (kernel/received_files.rs), which outlives the agent process.
//! A read the table does not hold is looked up in the store (`resolve`), so a click after a
//! restart still opens the file.
//!
//! The gate after a restart is "was the sender", not "is still a peer": the record in the
//! account's own bucket, keyed by the sender, is the proof that this account received this
//! file from that peer. A live P2P channel is not (the sender may be offline), and nor is a
//! current registration: a file someone sent you stays yours, as it does in Slack, after they
//! leave. Every disk check (inside the transfer root, still the same file) is made again on
//! each read (requests/file/read_pulled.rs).

use crate::kernel::conversations::kv::ConversationKv;
use crate::kernel::files::AgentFiles;
use crate::kernel::handover::THIS_AGENT;
use crate::kernel::pulled_files::PulledFileHook;
use crate::kernel::pulled_reads::{PulledKey, Recorded, Retention};
use crate::kernel::received_files::{self, Found};
use crate::kernel::Connection;
use citadel_internal_service_types::{LeaseHolder, ObjectId};
use citadel_sdk::logging::warn;
use citadel_sdk::prelude::Ratchet;
use parking_lot::RwLock;
use std::collections::HashMap;
use std::sync::Arc;
use web_time::{Instant, SystemTime, UNIX_EPOCH};

/// The session's cache of received files: a working set for in-order reads, not the record
/// (that is the account's store), so evicting from it loses nothing.
pub(crate) const MAX_CACHED_RECEIVED: usize = 256;

/// Records `file` on `cid`'s session under `key`.
pub(crate) fn record_saved<R: Ratchet>(
    connections: &RwLock<HashMap<u64, Connection<R>>>,
    cid: u64,
    key: PulledKey,
    file: Recorded,
    retention: Retention,
    now: Instant,
) {
    if let Some(conn) = connections.write().get_mut(&cid) {
        let table = match retention {
            Retention::PullWindow => &mut conn.pulled_reads,
            Retention::Session => &mut conn.received_reads,
        };
        table.record(key, file, retention, now);
    }
}

fn unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

/// The tick task's hook for `transfer`, an accepted chat file from `peer_cid`.
pub(crate) fn on_received<R: Ratchet>(
    connections: Arc<RwLock<HashMap<u64, Connection<R>>>>,
    files: Arc<dyn AgentFiles>,
    store: Arc<dyn ConversationKv>,
    cid: u64,
    peer_cid: u64,
    transfer: ObjectId,
) -> PulledFileHook {
    Box::new(move |info| {
        Box::pin(async move {
            let saved = info.file_path;
            // A file that is no longer a regular file records nothing.
            let Some(identity) = files.identify(&saved).await else {
                return;
            };
            let key = PulledKey {
                peer_cid: Some(peer_cid),
                virtual_directory: saved.clone(),
                transfer: Some(transfer),
            };
            let file = Recorded {
                saved,
                identity,
                transfer: Some(transfer),
            };
            // Found by its transfer, and by its path alone for a page that does not say.
            for key in [key.of_pull(), key] {
                let (file, at) = (file.clone(), info.picked_at);
                record_saved(&connections, cid, key, file, Retention::Session, at);
            }
            crate::rt::spawn(async move {
                let (now, saved) = (unix_secs(), file.saved.clone());
                let store = store.as_ref();
                let recorded =
                    received_files::record(store, THIS_AGENT, peer_cid, file, now, &*files);
                if let Err(e) = recorded.await {
                    warn!(target: "citadel", "received file {saved:?} for {cid} is readable this session only: {e}");
                }
            });
        })
    })
}

/// The sessions' received tables, as `resolve` reads and fills them.
pub(crate) trait ReceivedTables: Send + Sync {
    fn holds(&self, cid: u64, key: &PulledKey) -> bool;
    fn load(&self, cid: u64, key: &PulledKey, file: Recorded) -> Result<(), String>;
}

impl<R: Ratchet> ReceivedTables for RwLock<HashMap<u64, Connection<R>>> {
    fn holds(&self, cid: u64, key: &PulledKey) -> bool {
        self.read()
            .get(&cid)
            .is_some_and(|conn| conn.received_reads.holds(key))
    }

    fn load(&self, cid: u64, key: &PulledKey, file: Recorded) -> Result<(), String> {
        let mut lock = self.write();
        let conn = lock
            .get_mut(&cid)
            .ok_or_else(|| "read: Server Connection Not Found".to_string())?;
        if !conn.received_reads.holds(key) {
            conn.received_reads
                .record(key.clone(), file, Retention::Session, Instant::now());
        }
        Ok(())
    }
}

/// Whether a received file may be read by the agent that was asked.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Resolved {
    /// It is in the session's received table.
    Here,
    /// The device's other agent has it.
    With(LeaseHolder),
    /// The account never received it.
    Never,
}

/// What a person is told of a file that `holder`, and not the agent they use now, has.
pub(crate) fn held_elsewhere(holder: LeaseHolder) -> &'static str {
    match holder {
        LeaseHolder::InstalledAgent => {
            "This file is on this computer with the Citadel Agent. Start the agent to open it."
        }
        LeaseHolder::InPageAgent => {
            "This file is still in the browser it was received in. It is moved to the Citadel \
             Agent when that browser has Citadel open."
        }
    }
}

/// Makes `key` readable from `cid`'s received table, loading it from the account's store
/// when the session has not seen it (the agent restarted since).
pub(crate) async fn resolve(
    tables: &dyn ReceivedTables,
    store: &dyn ConversationKv,
    me: LeaseHolder,
    cid: u64,
    key: &PulledKey,
) -> Result<Resolved, String> {
    if tables.holds(cid, key) {
        return Ok(Resolved::Here);
    }
    let Some(sender) = key.peer_cid else {
        return Ok(Resolved::Never);
    };
    let at = &key.virtual_directory;
    match received_files::lookup(store, me, sender, at, key.transfer).await? {
        Found::Here(file) => tables.load(cid, key, file).map(|()| Resolved::Here),
        Found::With(holder) => Ok(Resolved::With(holder)),
        Found::Never => Ok(Resolved::Never),
    }
}

#[cfg(test)]
#[path = "received_reads_tests.rs"]
mod tests;
