//! Why a pair of accounts stopped being contacts, as the server keeps it for a while.
//!
//! A device that finds a contact gone from the server's list can then say who ended it instead
//! of only that it went. Only the other account's CID, who ended it and when are kept: no name.

use serde::{Deserialize, Serialize};
#[cfg(feature = "typescript")]
use ts_rs::TS;

/// Who ended a pair, from the side of the account told.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum EndedBy {
    /// This account, on this device or another of its devices.
    ThisAccount,
    /// The other account.
    Peer,
}

/// A pair that ended, from the side of one of its two accounts.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct EndedPair {
    /// The other account.
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub peer_cid: u64,
    pub ended_by: EndedBy,
    /// When the server ended it, in ms since the Unix epoch.
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub at_ms: u64,
}

/// How long, and how many, ended pairs a server keeps per account. Both are required: a server
/// that keeps none says so by having no retention at all.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct EndedPairRetention {
    pub max_age_ms: u64,
    pub max_per_account: usize,
}

/// What a store of one account's ended pairs should hold after `retained`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Retained {
    /// Newest first.
    pub kept: Vec<EndedPair>,
    /// The peers whose records are to be removed: too old, or past the account's limit.
    pub dropped: Vec<u64>,
}

impl EndedPairRetention {
    /// The records of one account that are kept at `now_ms`: at most `max_per_account`, the
    /// newest, none older than `max_age_ms`.
    pub fn retained(&self, mut records: Vec<EndedPair>, now_ms: u64) -> Retained {
        records.sort_by(|a, b| b.at_ms.cmp(&a.at_ms).then(a.peer_cid.cmp(&b.peer_cid)));
        let (mut kept, mut dropped) = (Vec::new(), Vec::new());
        for record in records {
            let young = now_ms.saturating_sub(record.at_ms) <= self.max_age_ms;
            match young && kept.len() < self.max_per_account {
                true => kept.push(record),
                false => dropped.push(record.peer_cid),
            }
        }
        Retained { kept, dropped }
    }
}

const RECORD_LEN: usize = 9;

impl EndedBy {
    fn to_byte(self) -> u8 {
        match self {
            Self::ThisAccount => 0,
            Self::Peer => 1,
        }
    }

    fn from_byte(byte: u8) -> Option<Self> {
        match byte {
            0 => Some(Self::ThisAccount),
            1 => Some(Self::Peer),
            _ => None,
        }
    }
}

impl EndedPair {
    /// The stored value: who ended it, then when (big-endian ms). The peer is the record's key.
    pub fn to_stored(self) -> [u8; RECORD_LEN] {
        let mut stored = [0u8; RECORD_LEN];
        stored[0] = self.ended_by.to_byte();
        stored[1..].copy_from_slice(&self.at_ms.to_be_bytes());
        stored
    }

    /// The record kept for `peer_cid` as `stored`, or `None` when it is not one.
    pub fn from_stored(peer_cid: u64, stored: &[u8]) -> Option<Self> {
        let stored: &[u8; RECORD_LEN] = stored.try_into().ok()?;
        let at_ms = u64::from_be_bytes(stored[1..].try_into().ok()?);
        Some(Self {
            peer_cid,
            ended_by: EndedBy::from_byte(stored[0])?,
            at_ms,
        })
    }
}

#[cfg(test)]
#[path = "ended_pair_tests.rs"]
mod ended_pair_tests;
