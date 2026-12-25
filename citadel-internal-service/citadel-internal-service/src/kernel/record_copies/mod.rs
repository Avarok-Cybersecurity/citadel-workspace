//! Which connections were lent this agent's account records, gave it some, or were refused either
//! (docs/AGENT-HANDOVER.md): one list, from which the page's list, the log and the notice are made.
//!
//! - list.rs: the rows and which of them are kept, pure.
//! - told.rs: a row in the words of the log, and the notice of accounts taken, pure.

pub(crate) mod list;
pub(crate) mod told;

use crate::kernel::p2p_kex::pins::{record_store_for, PeerKeyStore};
use citadel_internal_service_types::{RecordCopies, RecordCopyOutcome};
use citadel_sdk::logging::{error, info};
use citadel_sdk::prelude::BackendType;
use list::{Asker, List};
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

/// What the shipped log keeps of the list, at info.
pub const LOG_TARGET: &str = "citadel::account_records";

struct Open {
    list: List,
    store: Arc<dyn PeerKeyStore>,
}

/// The list, opened at the agent's start, which is when a new one begins.
#[derive(Default)]
pub(crate) struct Copies(Mutex<Option<Open>>);

impl Copies {
    pub(crate) async fn open(&self, backend: &BackendType, now_ms: u64) -> Result<(), String> {
        self.open_in(record_copies_store_for(backend)?, now_ms)
            .await
    }

    async fn open_in(&self, store: Arc<dyn PeerKeyStore>, now_ms: u64) -> Result<(), String> {
        let mut open = self.0.lock().await;
        if open.is_some() {
            return Ok(());
        }
        let list = match store.load().await? {
            Some(bytes) => List::decode(&bytes).unwrap_or_else(|why| {
                error!(target: "citadel", "[RECORDS] the list of copies could not be read, and begins again now: {why}");
                List::since(now_ms)
            }),
            None => List::since(now_ms),
        };
        store.save(list.encode()?).await?;
        *open = Some(Open { list, store });
        Ok(())
    }

    /// Lists what `conn` was answered. Never stands in the way of the answer: a list that cannot be
    /// saved is said in the log.
    pub(crate) async fn note(
        &self,
        conn: Uuid,
        asker: Asker,
        outcome: RecordCopyOutcome,
        now_ms: u64,
    ) {
        let mut open = self.0.lock().await;
        let Some(Open { list, store }) = open.as_mut() else {
            return error!(target: "citadel", "[RECORDS] a copy was not listed: the list is not open");
        };
        let noted = list.note(conn, asker, outcome, now_ms);
        if let Some(row) = noted.new_row {
            info!(target: LOG_TARGET, "[RECORDS] {}", told::line(row));
        }
        if !noted.save {
            return;
        }
        let saved = match list.encode() {
            Ok(bytes) => store.save(bytes).await,
            Err(why) => Err(why),
        };
        if let Err(why) = saved {
            error!(target: "citadel", "[RECORDS] the list of copies was not saved: {why}");
        }
    }

    pub(crate) async fn shown(&self, request_id: Uuid) -> Result<RecordCopies, String> {
        match self.0.lock().await.as_ref() {
            Some(open) => Ok(open.list.shown(request_id)),
            None => Err("the list of copies is not open".to_string()),
        }
    }
}

/// Where the list of copies of the account records is kept (kernel/record_copies):
/// `<data dir>/record-copies`, by the same rule as pins.
fn record_copies_store_for(backend: &BackendType) -> Result<Arc<dyn PeerKeyStore>, String> {
    record_store_for(
        backend,
        "record-copies",
        "record-copies.json",
        "record-copies.json.tmp",
    )
}

#[cfg(test)]
#[path = "tests.rs"]
mod tests;
