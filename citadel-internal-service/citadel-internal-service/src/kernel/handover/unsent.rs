//! What an account still had to send here, kept when another agent's record of it is taken.
//!
//! An account's record carries its ILM's queues, and taking one replaces them whole. An agent
//! that died may have queued messages after the other's last copy of it, and the record that
//! comes back does not know of them: taken as it is, they would be lost. So the rows the record
//! lacks are put back beside its own. One the other agent did know, and has sent since, goes out
//! again: nothing here can tell it from one it never had, and the conversation it arrives in
//! knows it by its own id (conversations/store.rs).

use super::ports::store_error;
use super::takeover::{NO_PEER, VALUES};
use super::Refusal;
use crate::kernel::apps::settings::AGENT_KEY_PREFIX;
use async_trait::async_trait;
use citadel_internal_service_connector::messenger::queue_row::{self, row_key, row_prefix};
use citadel_internal_service_connector::messenger::WrappedMessage;
use citadel_sdk::logging::error;
use citadel_sdk::prelude::{PersistenceHandler, Ratchet};
use intersession_layer_messaging::{MessageMetadata, QueueKind, Queued};
use std::collections::HashMap;

type Row = (String, Vec<u8>);
type Rows = HashMap<String, Vec<u8>>;

/// An account's values and the agent's own, as taking a record uses them.
#[async_trait]
pub(super) trait AccountValues: Send + Sync {
    /// The account's queued messages; none where it is not held.
    async fn rows(&self, cid: u64) -> Result<Rows, Refusal>;
    async fn put(&self, cid: u64, key: &str, row: Vec<u8>) -> Result<(), Refusal>;
    /// Replaces everything the account has, its queue included.
    async fn adopt(&self, record: Vec<u8>) -> Result<u64, Refusal>;
    /// Kept outside every account, so adopting a record leaves it.
    async fn set_aside(&self, cid: u64) -> Result<Option<Vec<u8>>, Refusal>;
    async fn put_aside(&self, cid: u64, rows: Option<Vec<u8>>) -> Result<(), Refusal>;
}

/// Takes `record` as `cid`'s and keeps what was still to be sent here. The rows are set aside
/// first: an agent stopped in between finds them when the hand-over is made again, as it is
/// whenever its lease was not recorded (side.rs).
pub(super) async fn adopt_keeping_unsent(
    store: &impl AccountValues,
    cid: u64,
    record: Vec<u8>,
) -> Result<u64, Refusal> {
    let aside: Vec<Row> = match store.set_aside(cid).await? {
        Some(aside) => bincode2::deserialize(&aside).map_err(store_error)?,
        None => Vec::new(),
    };
    let unsent = after(cid, aside, store.rows(cid).await?);
    if !unsent.is_empty() {
        let aside = bincode2::serialize(&unsent).map_err(store_error)?;
        store.put_aside(cid, Some(aside)).await?;
    }
    let adopted = store.adopt(record).await?;
    if unsent.is_empty() {
        return Ok(adopted);
    }
    for (key, row) in lacking(cid, unsent, &store.rows(cid).await?) {
        store.put(cid, &key, row).await?;
    }
    store.put_aside(cid, None).await?;
    Ok(adopted)
}

/// Where the rows of an account whose record is being taken wait: the agent's own bucket.
const AGENT: u64 = 0;
fn aside_key(cid: u64) -> String {
    format!("{AGENT_KEY_PREFIX}unsent_{cid}")
}

#[async_trait]
impl<R: Ratchet> AccountValues for PersistenceHandler<R, R> {
    async fn rows(&self, cid: u64) -> Result<Rows, Refusal> {
        if !self.cid_is_registered(cid).await.map_err(store_error)? {
            return Ok(Rows::new());
        }
        let values = self.get_byte_map_values_by_key(cid, NO_PEER, VALUES);
        let mut values = values.await.map_err(store_error)?;
        let queued = row_prefix(QueueKind::Outbound, cid);
        values.retain(|key, _| key.starts_with(&queued));
        Ok(values)
    }

    async fn put(&self, cid: u64, key: &str, row: Vec<u8>) -> Result<(), Refusal> {
        let put = self.store_byte_map_value(cid, NO_PEER, VALUES, key, row);
        let _before = put.await.map_err(store_error)?;
        Ok(())
    }

    async fn adopt(&self, record: Vec<u8>) -> Result<u64, Refusal> {
        self.adopt_account_record(record).await.map_err(store_error)
    }

    async fn set_aside(&self, cid: u64) -> Result<Option<Vec<u8>>, Refusal> {
        self.get_byte_map_value(AGENT, NO_PEER, VALUES, &aside_key(cid))
            .await
            .map_err(store_error)
    }

    async fn put_aside(&self, cid: u64, rows: Option<Vec<u8>>) -> Result<(), Refusal> {
        let key = aside_key(cid);
        let _before = match rows {
            Some(rows) => {
                self.store_byte_map_value(AGENT, NO_PEER, VALUES, &key, rows)
                    .await
            }
            None => {
                self.remove_byte_map_value(AGENT, NO_PEER, VALUES, &key)
                    .await
            }
        }
        .map_err(store_error)?;
        Ok(())
    }
}

pub(super) fn id_of(row: &[u8]) -> Option<u64> {
    let row = queue_row::decode(row).ok()?;
    Some(row.message.message_id())
}

/// `aside` in its order, then what else is queued `here`. A hand-over cut short may have put some
/// of `aside` back under other ids, so a message is known by all but its id.
fn after(cid: u64, aside: Vec<Row>, here: Rows) -> Vec<Row> {
    let message = |row: &[u8]| under_id(cid, row, 0).ok();
    let known: Vec<_> = aside.iter().map(|(_, row)| message(row)).collect();
    let mut here: Vec<Row> = here.into_iter().collect();
    here.retain(|(_, row)| !known.contains(&message(row)));
    here.sort_by_key(|(_, row)| id_of(row));
    aside.into_iter().chain(here).collect()
}

/// The rows of `unsent` that `record` lacks, and the keys they are to be stored under. Both agents
/// may have given one id to two messages: the one queued here then takes an id above all others,
/// and so does each one queued after it, or they would overtake it.
pub(super) fn lacking(cid: u64, unsent: Vec<Row>, record: &Rows) -> Vec<Row> {
    let rows = unsent.iter().map(|(_, row)| row).chain(record.values());
    let mut above = rows.filter_map(|row| id_of(row)).max().unwrap_or_default();
    let mut moving = false;
    let mut lacking = Vec::new();
    for (key, row) in unsent {
        let theirs = record.get(&key);
        if theirs == Some(&row) {
            continue;
        }
        moving |= theirs.is_some();
        if !moving {
            lacking.push((key, row));
            continue;
        }
        above += 1;
        match under_id(cid, &row, above) {
            Ok(moved) => lacking.push(moved),
            Err(why) => {
                error!(target: "citadel", "[HANDOVER] {cid}: a message queued here could not be kept: {why}")
            }
        }
    }
    lacking
}

pub(super) fn under_id(cid: u64, row: &[u8], id: u64) -> Result<(String, Vec<u8>), String> {
    let Queued {
        message,
        queued_at_ms,
    } = queue_row::decode(row)?;
    let peer = message.destination_id();
    let moved = Queued {
        message: WrappedMessage::construct_from_parts(
            message.source_id(),
            peer,
            id,
            message.contents().clone(),
        ),
        queued_at_ms,
    };
    let key = row_key(QueueKind::Outbound, cid, peer, id);
    Ok((key, queue_row::encode(&moved)?))
}

#[cfg(test)]
#[path = "unsent_tests.rs"]
pub(super) mod tests;

#[cfg(test)]
#[path = "unsent_cut_short_tests.rs"]
mod cut_short_tests;
