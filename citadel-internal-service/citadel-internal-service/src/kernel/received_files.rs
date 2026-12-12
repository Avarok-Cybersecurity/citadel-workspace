//! The chat files an account received, kept in that account's own LocalDB bucket so a
//! click on one opens it after the agent restarts, however many RE-VFS pulls came since.
//!
//! One record per file, under `received:{sender}:{saved path}`: the identity the file had
//! when its reception completed. The key is the whole grant: the account's own bucket says
//! whose file it is, the sender in the key must match the read's peer, and the path is the
//! one the agent itself reported. `received:` is reserved (requests/local_db), so no window
//! can write, read, list or clear one; only the accept hook writes them.
//!
//! The read re-checks everything against the disk (requests/file/read_pulled.rs): inside
//! the transfer root, and still the file recorded, so a replaced file is refused. The record
//! also names the transfer that brought the file: the chat entry of another transfer, whose
//! file the person deleted before this one took its name, does not open this one.
//!
//! The account moves between the device's two agents (kernel/handover), and its records with it,
//! while each file stays on the agent that stored it until it is moved. A record therefore says
//! which agent holds the file. Its key never changes, since chat entries name the file by it; a
//! file that was moved has its new path in the record. Its old path is then free where it was, so
//! a later file may be received there: the moved one's record steps aside, to a key that names
//! its transfer too, and each entry still finds its own.
//!
//! Bounded at `MAX_RECEIVED_RECORDS`. Past it the oldest records whose files are no longer
//! on disk are dropped; a record whose file is still there is never dropped, because its
//! bytes are what the person would lose the click to. A record is ~200 bytes, so the
//! bucket is bounded by the agent's own transfer folder rather than by a guess at chat
//! history. Pure over its store and the disk check (SBIO).

use crate::kernel::conversations::kv::{ConversationKv, KvResult};
use crate::kernel::files::Presence;
use crate::kernel::pulled_reads::Recorded;
pub(crate) use crate::kernel::received_record::RECEIVED_KEY_PREFIX;
use crate::kernel::received_record::{displaced_key, key, named_by, Place, ReceivedRecord};
use citadel_internal_service_types::{LeaseHolder, ObjectId};
use std::path::{Path, PathBuf};

/// Records kept before the sweep drops those whose files are gone.
pub(crate) const MAX_RECEIVED_RECORDS: usize = 4096;

/// What the ledger says of a file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Found {
    /// It is with the agent that asked.
    Here(Recorded),
    /// The device's other agent has it.
    With(LeaseHolder),
    /// The account never received it.
    Never,
}

/// A file in the ledger: its record's key, who sent it, the agent that has it, the path its chat
/// entry names it by, and the file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Entry {
    pub key: String,
    pub sender: u64,
    pub holder: LeaseHolder,
    pub at: PathBuf,
    pub file: Recorded,
}

/// Records `file`, received from `sender` by the agent `me`, then sweeps past the bound.
pub(crate) async fn record(
    store: &dyn ConversationKv,
    me: LeaseHolder,
    sender: u64,
    file: Recorded,
    recorded_at_secs: u64,
    on_disk: &dyn Presence,
) -> KvResult<()> {
    let at = file.saved.clone();
    let key = key(sender, &at);
    step_aside(store, me, sender, &at, &key).await?;
    write(store, me, &key, file, recorded_at_secs).await?;
    sweep(store, me, on_disk).await
}

/// Keeps the record at `key` under a key of its own when its file is with the other agent. One
/// whose file was here is gone, or the path would not have been free.
async fn step_aside(
    store: &dyn ConversationKv,
    me: LeaseHolder,
    sender: u64,
    at: &Path,
    key: &str,
) -> KvResult<()> {
    let Some(bytes) = store.get(key).await? else {
        return Ok(());
    };
    match serde_json::from_slice::<ReceivedRecord>(&bytes) {
        Ok(record) if record.holder() != me => match record.transfer {
            Some(transfer) => store.set(&displaced_key(sender, at, transfer), bytes).await,
            None => Ok(()),
        },
        // What cannot be read opens nothing.
        _ => Ok(()),
    }
}

async fn write(
    store: &dyn ConversationKv,
    holder: LeaseHolder,
    key: &str,
    file: Recorded,
    recorded_at_secs: u64,
) -> KvResult<()> {
    let value = serde_json::to_vec(&ReceivedRecord {
        identity: file.identity,
        recorded_at_secs,
        transfer: file.transfer,
        place: Some(Place {
            holder,
            saved: file.saved,
        }),
    })
    .map_err(|e| format!("could not encode a received-file record: {e}"))?;
    store.set(key, value).await
}

async fn read(store: &dyn ConversationKv, key: &str) -> KvResult<Option<ReceivedRecord>> {
    let Some(bytes) = store.get(key).await? else {
        return Ok(None);
    };
    serde_json::from_slice(&bytes)
        .map(Some)
        .map_err(|e| format!("a received-file record is unreadable: {e}"))
}

/// The file this account received from `sender` at `at`, the one `transfer` brought where that is
/// known, as the agent `me` may use it.
pub(crate) async fn lookup(
    store: &dyn ConversationKv,
    me: LeaseHolder,
    sender: u64,
    at: &Path,
    transfer: Option<ObjectId>,
) -> KvResult<Found> {
    let aside = match transfer {
        Some(transfer) => read(store, &displaced_key(sender, at, transfer)).await?,
        None => None,
    };
    let record = match aside {
        None => read(store, &key(sender, at)).await?,
        aside => aside,
    };
    Ok(match record {
        None => Found::Never,
        Some(record) if record.holder() != me => Found::With(record.holder()),
        Some(record) => Found::Here(record.file(at)),
    })
}

/// Every file the account received, with the agent that has it.
pub(crate) async fn entries(store: &dyn ConversationKv) -> KvResult<Vec<Entry>> {
    let mut entries = Vec::new();
    for key in store.keys().await? {
        if named_by(&key).is_some() {
            entries.extend(entry(store, &key).await?);
        }
    }
    Ok(entries)
}

/// The file recorded at `key`.
pub(crate) async fn entry(store: &dyn ConversationKv, key: &str) -> KvResult<Option<Entry>> {
    let Some((sender, at)) = named_by(key) else {
        return Ok(None);
    };
    Ok(read(store, key).await?.map(|record| Entry {
        key: key.to_string(),
        sender,
        holder: record.holder(),
        file: record.file(&at),
        at,
    }))
}

/// Records that the agent `me` now has the file of `entry`: a copy of it, at `copy.saved`. The
/// transfer that brought it stays the one recorded. False if its record has changed since.
pub(crate) async fn moved_here(
    store: &dyn ConversationKv,
    me: LeaseHolder,
    entry: &Entry,
    copy: Recorded,
) -> KvResult<bool> {
    let Some(record) = read(store, &entry.key).await? else {
        return Ok(false);
    };
    let at_secs = record.recorded_at_secs;
    if record.holder() != entry.holder || record.file(&entry.at) != entry.file {
        return Ok(false);
    }
    let copy = Recorded {
        transfer: entry.file.transfer,
        ..copy
    };
    let written = write(store, me, &entry.key, copy, at_secs);
    written.await.map(|()| true)
}

/// Past the bound, drops the records of files that are gone. A file the other agent has is not
/// gone: only that agent can say.
async fn sweep(
    store: &dyn ConversationKv,
    me: LeaseHolder,
    on_disk: &dyn Presence,
) -> KvResult<()> {
    let keys: Vec<String> = store
        .keys()
        .await?
        .into_iter()
        .filter(|k| k.starts_with(RECEIVED_KEY_PREFIX))
        .collect();
    let mut over = keys.len().saturating_sub(MAX_RECEIVED_RECORDS);
    if over == 0 {
        return Ok(());
    }
    let mut gone: Vec<(u64, String)> = Vec::new();
    for k in keys {
        let Some(bytes) = store.get(&k).await? else {
            continue;
        };
        let recorded_at = match (named_by(&k), serde_json::from_slice(&bytes)) {
            (Some((_, at)), Ok(record)) => {
                let record: ReceivedRecord = record;
                let at_secs = record.recorded_at_secs;
                if record.holder() != me || on_disk.holds(&record.file(&at).saved).await {
                    continue;
                }
                at_secs
            }
            // A record that names no file, or says nothing, opens nothing.
            _ => 0,
        };
        gone.push((recorded_at, k));
    }
    gone.sort();
    for (_, k) in gone {
        if over == 0 {
            break;
        }
        store.delete(&k).await?;
        over -= 1;
    }
    Ok(())
}

#[cfg(test)]
#[path = "received_files_tests.rs"]
mod tests;
