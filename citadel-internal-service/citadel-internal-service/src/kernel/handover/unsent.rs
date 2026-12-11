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
use citadel_internal_service_connector::messenger::queue_row::{self, row_key, row_prefix};
use citadel_internal_service_connector::messenger::WrappedMessage;
use citadel_sdk::logging::error;
use citadel_sdk::prelude::{PersistenceHandler, Ratchet};
use intersession_layer_messaging::{MessageMetadata, QueueKind, Queued};
use std::collections::HashMap;

type Rows = HashMap<String, Vec<u8>>;

pub(super) struct UnsentRows(Rows);

async fn rows_of<R: Ratchet>(store: &PersistenceHandler<R, R>, cid: u64) -> Result<Rows, Refusal> {
    let values = store.get_byte_map_values_by_key(cid, NO_PEER, VALUES);
    let mut values = values.await.map_err(store_error)?;
    let queued = row_prefix(QueueKind::Outbound, cid);
    values.retain(|key, _| key.starts_with(&queued));
    Ok(values)
}

impl UnsentRows {
    /// Every message of `cid`'s queued here.
    pub(super) async fn of<R: Ratchet>(
        store: &PersistenceHandler<R, R>,
        cid: u64,
    ) -> Result<Self, Refusal> {
        match store.cid_is_registered(cid).await.map_err(store_error)? {
            true => Ok(Self(rows_of(store, cid).await?)),
            false => Ok(Self(Rows::new())),
        }
    }

    /// Puts back those that the record now stored for `cid` does not have.
    pub(super) async fn put_back<R: Ratchet>(
        self,
        store: &PersistenceHandler<R, R>,
        cid: u64,
    ) -> Result<(), Refusal> {
        for (key, row) in lacking(cid, self.0, &rows_of(store, cid).await?) {
            let put = store.store_byte_map_value(cid, NO_PEER, VALUES, &key, row);
            let _none = put.await.map_err(store_error)?;
        }
        Ok(())
    }
}

/// The rows of `here` that `record` lacks, and the keys they are to be stored under. Both agents
/// may have given one id to two messages: the one queued here then takes an id above all others.
fn lacking(cid: u64, here: Rows, record: &Rows) -> Vec<(String, Vec<u8>)> {
    let mut above = here
        .values()
        .chain(record.values())
        .filter_map(|row| queue_row::decode(row).ok())
        .map(|row| row.message.message_id())
        .max()
        .unwrap_or_default();
    let mut here: Vec<_> = here.into_iter().collect();
    here.sort_by_key(|(_, row)| queue_row::decode(row).ok().map(|r| r.message.message_id()));
    let mut lacking = Vec::new();
    for (key, row) in here {
        match record.get(&key) {
            None => lacking.push((key, row)),
            Some(same) if *same == row => {}
            Some(_another) => {
                above += 1;
                match under_id(cid, &row, above) {
                    Ok(moved) => lacking.push(moved),
                    Err(why) => {
                        error!(target: "citadel", "[HANDOVER] {cid}: a message queued here could not be kept: {why}")
                    }
                }
            }
        }
    }
    lacking
}

fn under_id(cid: u64, row: &[u8], id: u64) -> Result<(String, Vec<u8>), String> {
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
mod tests;
