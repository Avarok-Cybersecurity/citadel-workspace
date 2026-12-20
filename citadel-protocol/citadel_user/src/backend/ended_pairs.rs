//! The pairs that ended, kept per account through the backend's byte map, so a
//! device that finds a contact gone can be told who ended it (`PeerSignal::GetEndedPairs`).
//!
//! Layout: `(cid, 0, "ended_pairs", <peer cid, decimal>)` → [`EndedPair::to_stored`]. One record
//! per peer: a pair that ends again replaces its record. Every write and every read keeps only
//! what the server's [`EndedPairRetention`] allows, so nothing older is ever returned.

use crate::backend::PersistenceHandler;
use crate::misc::AccountError;
use citadel_crypt::ratchets::Ratchet;
use citadel_types::proto::{EndedBy, EndedPair, EndedPairRetention};
use std::collections::HashMap;

const ENDED_PAIRS: &str = "ended_pairs";
const NO_PEER: u64 = 0;

fn read(stored: HashMap<String, Vec<u8>>) -> Result<Vec<EndedPair>, AccountError> {
    stored
        .into_iter()
        .map(|(peer, value)| {
            peer.parse::<u64>()
                .ok()
                .and_then(|peer_cid| EndedPair::from_stored(peer_cid, &value))
                .ok_or_else(|| AccountError::msg("a stored ended pair is not one"))
        })
        .collect()
}

/// `cid`'s records with `added` among them, cut to `retention` at `now_ms`, written back in one
/// change. Returns what is kept, newest first.
async fn retain<R: Ratchet, Fcm: Ratchet>(
    pers: &PersistenceHandler<R, Fcm>,
    retention: &EndedPairRetention,
    cid: u64,
    added: Option<EndedPair>,
    now_ms: u64,
) -> Result<Vec<EndedPair>, AccountError> {
    let mut records = read(
        pers.get_byte_map_values_by_key(cid, NO_PEER, ENDED_PAIRS)
            .await?,
    )?;
    if let Some(added) = added {
        records.retain(|record| record.peer_cid != added.peer_cid);
        records.push(added);
    }
    let retained = retention.retained(records, now_ms);
    let dropped = retained.dropped.iter().map(|peer| (peer.to_string(), None));
    let mut changes: Vec<(String, Option<Vec<u8>>)> = dropped.collect();
    if let Some(added) = added.filter(|added| retained.kept.contains(added)) {
        changes.push((added.peer_cid.to_string(), Some(added.to_stored().to_vec())));
    }
    if !changes.is_empty() {
        pers.change_byte_map_values(cid, NO_PEER, ENDED_PAIRS, changes)
            .await?;
    }
    Ok(retained.kept)
}

/// `ended_by` ended its pair with `other` at `now_ms`: each of the two keeps it, from its side.
pub async fn on_ended<R: Ratchet, Fcm: Ratchet>(
    pers: &PersistenceHandler<R, Fcm>,
    retention: &EndedPairRetention,
    ended_by: u64,
    other: u64,
    now_ms: u64,
) -> Result<(), AccountError> {
    let sides = [
        (ended_by, other, EndedBy::ThisAccount),
        (other, ended_by, EndedBy::Peer),
    ];
    for (cid, peer_cid, side) in sides {
        let record = EndedPair {
            peer_cid,
            ended_by: side,
            at_ms: now_ms,
        };
        let _kept = retain(pers, retention, cid, Some(record), now_ms).await?;
    }
    Ok(())
}

/// The pairs `cid` was in that ended and are still kept at `now_ms`, newest first.
pub async fn of<R: Ratchet, Fcm: Ratchet>(
    pers: &PersistenceHandler<R, Fcm>,
    retention: &EndedPairRetention,
    cid: u64,
    now_ms: u64,
) -> Result<Vec<EndedPair>, AccountError> {
    retain(pers, retention, cid, None, now_ms).await
}
