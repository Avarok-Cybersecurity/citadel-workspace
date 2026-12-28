//! What a superseded account record still had to send.
//!
//! A record older than this agent's own is not taken (manifest.rs `newer`), and its ILM queue
//! would go with it: a message the other agent queued after its copy of this one, and never sent,
//! was lost (a browser handing its accounts back to an installed agent that restarted under a new
//! lease, ae388aee7). So the record's outbound rows this agent lacks are added to the account's own
//! queue, and nothing else of the record is taken.
//!
//! A message is known by all but its id: its peer, its contents and when it was queued. They are
//! counted, not merely matched, so two alike queued there are two here, and one both hold is one.

use super::ports::store_error;
use super::takeover::{NO_PEER, VALUES};
use super::unsent::{id_of, lacking, under_id, AccountValues};
use super::Refusal;
use citadel_internal_service_connector::messenger::queue_row::row_prefix;
use citadel_sdk::prelude::Ratchet;
use citadel_user::client_account::ClientNetworkAccount;
use citadel_user::serialization::SyncIO;
use intersession_layer_messaging::QueueKind;
use std::collections::HashMap;

type Row = (String, Vec<u8>);
type Rows = HashMap<String, Vec<u8>>;

/// The outbound queue `record` carries for `cid`, read without taking the record.
pub(super) fn outbound_rows<R: Ratchet>(cid: u64, record: Vec<u8>) -> Result<Rows, Refusal> {
    let account =
        ClientNetworkAccount::<R, R>::deserialize_from_owned_vector(record).map_err(store_error)?;
    if account.get_cid() != cid {
        return Err(store_error("an account record filed under another CID"));
    }
    let state = account.read();
    let values = state
        .byte_map
        .get(&NO_PEER)
        .and_then(|keys| keys.get(VALUES));
    Ok(values
        .map(|values| outbound(cid, values))
        .unwrap_or_default())
}

/// Of an account's `values`, its outbound queue.
pub(super) fn outbound(cid: u64, values: &Rows) -> Rows {
    let queued = row_prefix(QueueKind::Outbound, cid);
    let rows = values.iter().filter(|(key, _)| key.starts_with(&queued));
    rows.map(|(key, row)| (key.clone(), row.clone())).collect()
}

/// Of `theirs`, in queue order, each message as many more times as it is there than `here`.
pub(super) fn missing(cid: u64, theirs: Rows, here: &Rows) -> Vec<Row> {
    let message = |row: &[u8]| under_id(cid, row, 0).ok().map(|(_, message)| message);
    let mut held: HashMap<Option<Vec<u8>>, usize> = HashMap::new();
    for row in here.values() {
        *held.entry(message(row)).or_default() += 1;
    }
    let mut theirs: Vec<Row> = theirs.into_iter().collect();
    theirs.sort_by_key(|(_, row)| id_of(row));
    theirs.retain(|(_, row)| match held.get_mut(&message(row)) {
        Some(count) if *count > 0 => {
            *count -= 1;
            false
        }
        _ => true,
    });
    theirs
}

/// Queues for `cid` what `theirs` holds and this agent does not; returns how many were added.
pub(super) async fn keep_unsent_of(
    store: &impl AccountValues,
    cid: u64,
    theirs: Rows,
) -> Result<usize, Refusal> {
    let here = store.rows(cid).await?;
    let added = lacking(cid, missing(cid, theirs, &here), &here);
    for (key, row) in &added {
        store.put(cid, key, row.clone()).await?;
    }
    Ok(added.len())
}

#[cfg(test)]
#[path = "unsent_superseded_tests.rs"]
mod tests;
