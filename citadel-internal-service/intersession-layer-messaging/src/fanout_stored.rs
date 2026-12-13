//! The fan-out record (fanout.rs) as stored under `ilm_fanouts`. Pure: no I/O here.
//!
//! The first format was bare bincode of `FanoutBook`, which writes each copy's device with the
//! queue id's `Serialize` -- the WIRE form, and the agent's `PeerAddress` puts only its cid on
//! the wire. Read back, every copy named its account's first device: a second device's copies
//! looked missing, the record called for them again, and that device received each message
//! twice after a restart.
//!
//! This format (`MAGIC`, `FANOUT_FORMAT_V2`) stores each device whole
//! (`MessageMetadata::stored_peer`). A record without the envelope is the first format and is
//! read as it always was, its devices first devices; the next save writes it in this one.
//! `MAGIC` cannot begin the first format in practice: it would be a `next_serial` above 1.1e9.

use crate::delivery::Target;
use crate::fanout::{Fanout, FanoutBook};
use crate::MessageMetadata;
use serde::{Deserialize, Serialize};

const MAGIC: [u8; 4] = *b"ILMF";
/// The first format, bare bincode of `FanoutBook`, had no envelope and so no number of its own.
pub(crate) const FANOUT_FORMAT_V2: u8 = 2;

/// APPEND-ONLY with its parts (ci/persisted-formats.txt): a new layout takes the next version.
#[derive(Serialize, Deserialize)]
#[serde(bound = "M: Serialize + serde::de::DeserializeOwned")]
pub(crate) struct StoredFanoutBook<M: MessageMetadata> {
    next_serial: u64,
    records: Vec<StoredFanout<M>>,
}

#[derive(Serialize, Deserialize)]
#[serde(bound = "M: Serialize + serde::de::DeserializeOwned")]
struct StoredFanout<M: MessageMetadata> {
    serial: u64,
    account: M::AccountId,
    message: M,
    recipients: Vec<StoredTarget<M>>,
    own: Vec<StoredTarget<M>>,
    reported: bool,
}

#[derive(Serialize, Deserialize)]
#[serde(bound = "M: MessageMetadata")]
struct StoredTarget<M: MessageMetadata> {
    /// `MessageMetadata::stored_peer`: the whole device.
    device: Vec<u8>,
    id: M::MessageId,
    acked: bool,
}

fn targets_out<M: MessageMetadata>(targets: &[Target<M>]) -> Result<Vec<StoredTarget<M>>, String> {
    targets
        .iter()
        .map(|t| {
            Ok(StoredTarget {
                device: M::stored_peer(&t.device)?,
                id: t.id,
                acked: t.acked,
            })
        })
        .collect()
}

fn targets_in<M: MessageMetadata>(targets: Vec<StoredTarget<M>>) -> Result<Vec<Target<M>>, String> {
    targets
        .into_iter()
        .map(|t| {
            Ok(Target {
                device: M::peer_from_stored(&t.device)?,
                id: t.id,
                acked: t.acked,
            })
        })
        .collect()
}

/// `book` in the current format.
pub(crate) fn encode<M>(book: &FanoutBook<M>) -> Result<Vec<u8>, String>
where
    M: MessageMetadata + Clone + Serialize + for<'de> Deserialize<'de>,
{
    let records = book
        .records
        .iter()
        .map(|r| {
            Ok(StoredFanout {
                serial: r.serial,
                account: r.account,
                message: r.message.clone(),
                recipients: targets_out(&r.recipients)?,
                own: targets_out(&r.own)?,
                reported: r.reported,
            })
        })
        .collect::<Result<Vec<_>, String>>()?;
    let stored = StoredFanoutBook {
        next_serial: book.next_serial,
        records,
    };
    let body = bincode2::serialize(&stored).map_err(|e| e.to_string())?;
    Ok([&MAGIC[..], &[FANOUT_FORMAT_V2], &body].concat())
}

/// A stored record in either format.
pub(crate) fn decode<M>(bytes: &[u8]) -> Result<FanoutBook<M>, String>
where
    M: MessageMetadata + Clone + Serialize + for<'de> Deserialize<'de>,
{
    let Some(rest) = bytes.strip_prefix(&MAGIC[..]) else {
        return bincode2::deserialize(bytes).map_err(|e| format!("the first format: {e}"));
    };
    let body = match rest.split_first() {
        Some((&FANOUT_FORMAT_V2, body)) => body,
        Some((version, _)) => return Err(format!("format {version}, which this build predates")),
        None => return Err("a torn record".to_string()),
    };
    let stored: StoredFanoutBook<M> =
        bincode2::deserialize(body).map_err(|e| format!("format {FANOUT_FORMAT_V2}: {e}"))?;
    let records = stored
        .records
        .into_iter()
        .map(|r| {
            Ok(Fanout {
                serial: r.serial,
                account: r.account,
                message: r.message,
                recipients: targets_in(r.recipients)?,
                own: targets_in(r.own)?,
                reported: r.reported,
            })
        })
        .collect::<Result<Vec<_>, String>>()?;
    Ok(FanoutBook {
        next_serial: stored.next_serial,
        records,
        ..FanoutBook::default()
    })
}

#[cfg(test)]
#[path = "fanout_stored_tests.rs"]
mod tests;
