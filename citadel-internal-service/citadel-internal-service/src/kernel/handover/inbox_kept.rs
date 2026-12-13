//! What waited here for a window, kept when another agent's record of the account is taken.
//!
//! The frames only a window can act on wait in the account's own values
//! (conversations/window_inbox.rs), so they travel with its record, and taking a record replaces
//! them whole. An agent that died may have kept frames after the other's last copy, and the record
//! that comes back does not know of them: taken as it is, they would be lost. So, as with the
//! messages still to be sent (unsent.rs), the frames the record lacks are put back beside its own,
//! under numbers its index has not used, in the order they arrived, within the inbox's limits.
//! One the other agent did know, and handed to a window since, is handed again: nothing here can
//! tell it from one it never had.

use super::ports::store_error;
use super::takeover::{NO_PEER, VALUES};
use super::Refusal;
use crate::kernel::apps::settings::AGENT_KEY_PREFIX;
use crate::kernel::conversations::window_inbox::{
    frame_key, Entry, InboxLimits, Index, INDEX_KEY, WINDOW_INBOX_LIMITS,
};
use async_trait::async_trait;
use citadel_sdk::logging::warn;
use citadel_sdk::prelude::{PersistenceHandler, Ratchet};
use std::collections::{BTreeMap, HashMap};
use std::future::Future;

pub(super) type Rows = HashMap<String, Vec<u8>>;
/// A frame that waited, with its place in the index.
pub(super) type Held = Vec<(Entry, Vec<u8>)>;
type Written = (String, Option<Vec<u8>>);

const INBOX_PREFIX: &str = "agent:window_inbox:";

/// The account's window inbox, and a place outside every account to hold it while one is taken.
#[async_trait]
pub(super) trait InboxValues: Send + Sync {
    /// The inbox's index and frames, by key; none where the account is not held.
    async fn inbox(&self, cid: u64) -> Result<Rows, Refusal>;
    /// Writes all of `changes` to the account's values together.
    async fn change_inbox(&self, cid: u64, changes: Vec<Written>) -> Result<(), Refusal>;
    async fn inbox_aside(&self, cid: u64) -> Result<Option<Vec<u8>>, Refusal>;
    async fn put_inbox_aside(&self, cid: u64, held: Option<Vec<u8>>) -> Result<(), Refusal>;
}

/// Runs `adopt`, which takes a record as `cid`'s, and keeps what waited here for a window. The
/// frames are set aside first: an agent stopped in between finds them when the hand-over is made
/// again.
pub(super) async fn adopt_keeping_inbox(
    store: &impl InboxValues,
    cid: u64,
    adopt: impl Future<Output = Result<u64, Refusal>>,
) -> Result<u64, Refusal> {
    let mut held: Held = match store.inbox_aside(cid).await? {
        Some(aside) => bincode2::deserialize(&aside).map_err(store_error)?,
        None => Vec::new(),
    };
    for frame in waiting(&store.inbox(cid).await?)? {
        if !held.iter().any(|(_, bytes)| *bytes == frame.1) {
            held.push(frame);
        }
    }
    if !held.is_empty() {
        let aside = bincode2::serialize(&held).map_err(store_error)?;
        store.put_inbox_aside(cid, Some(aside)).await?;
    }
    let adopted = adopt.await?;
    if held.is_empty() {
        return Ok(adopted);
    }
    let theirs = store.inbox(cid).await?;
    let changes = merged(cid, &theirs, held, &WINDOW_INBOX_LIMITS)?;
    store.change_inbox(cid, changes).await?;
    store.put_inbox_aside(cid, None).await?;
    Ok(adopted)
}

/// The frames `rows` hold, in the order their index gives; one it names and lacks is passed over.
pub(super) fn waiting(rows: &Rows) -> Result<Held, Refusal> {
    let index = index_of(rows)?;
    Ok(index
        .entries
        .into_iter()
        .filter_map(|entry| Some((entry, rows.get(&frame_key(entry.seq))?.clone())))
        .collect())
}

fn index_of(rows: &Rows) -> Result<Index, Refusal> {
    match rows.get(INDEX_KEY) {
        Some(bytes) => bincode2::deserialize(bytes).map_err(store_error),
        None => Ok(Index::default()),
    }
}

/// The writes that put the frames of `held` that `theirs` lacks beside its own.
pub(super) fn merged(
    cid: u64,
    theirs: &Rows,
    mut held: Held,
    limits: &InboxLimits,
) -> Result<Vec<Written>, Refusal> {
    let mut index = index_of(theirs)?;
    let known: Vec<Vec<u8>> = waiting(theirs)?.into_iter().map(|(_, b)| b).collect();
    held.retain(|(_, bytes)| !known.contains(bytes));
    held.sort_by_key(|(entry, _)| entry.at_ms);
    let mut added: BTreeMap<u64, Vec<u8>> = BTreeMap::new();
    let mut removed: Vec<u64> = Vec::new();
    for (entry, bytes) in held {
        match index.admit(entry.peer, entry.bytes, entry.at_ms, limits) {
            Ok((seq, evicted)) => {
                let _none = added.insert(seq, bytes);
                for gone in evicted {
                    if added.remove(&gone.entry.seq).is_none() {
                        removed.push(gone.entry.seq);
                    }
                }
            }
            Err(why) => {
                warn!(target: "citadel", "[HANDOVER] {cid}: a frame for a window could not be kept: {why:?}")
            }
        }
    }
    index.entries.sort_by_key(|entry| entry.at_ms);
    let mut changes: Vec<Written> = added
        .into_iter()
        .map(|(seq, b)| (frame_key(seq), Some(b)))
        .collect();
    changes.extend(removed.into_iter().map(|seq| (frame_key(seq), None)));
    let index = (!index.entries.is_empty())
        .then(|| bincode2::serialize(&index).map_err(store_error))
        .transpose()?;
    changes.push((INDEX_KEY.to_string(), index));
    Ok(changes)
}

/// Where the frames of an account whose record is being taken wait: the agent's own bucket.
const AGENT: u64 = 0;
fn aside_key(cid: u64) -> String {
    format!("{AGENT_KEY_PREFIX}window_inbox_aside_{cid}")
}

#[async_trait]
impl<R: Ratchet> InboxValues for PersistenceHandler<R, R> {
    async fn inbox(&self, cid: u64) -> Result<Rows, Refusal> {
        if !self.cid_is_registered(cid).await.map_err(store_error)? {
            return Ok(Rows::new());
        }
        let values = self.get_byte_map_values_by_key(cid, NO_PEER, VALUES);
        let mut values = values.await.map_err(store_error)?;
        values.retain(|key, _| key.starts_with(INBOX_PREFIX));
        Ok(values)
    }

    async fn change_inbox(&self, cid: u64, changes: Vec<Written>) -> Result<(), Refusal> {
        self.change_byte_map_values(cid, NO_PEER, VALUES, changes)
            .await
            .map_err(store_error)
    }

    async fn inbox_aside(&self, cid: u64) -> Result<Option<Vec<u8>>, Refusal> {
        self.get_byte_map_value(AGENT, NO_PEER, VALUES, &aside_key(cid))
            .await
            .map_err(store_error)
    }

    async fn put_inbox_aside(&self, cid: u64, held: Option<Vec<u8>>) -> Result<(), Refusal> {
        let key = aside_key(cid);
        let _before = match held {
            Some(held) => {
                self.store_byte_map_value(AGENT, NO_PEER, VALUES, &key, held)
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

#[cfg(test)]
#[path = "inbox_kept_tests.rs"]
mod tests;
