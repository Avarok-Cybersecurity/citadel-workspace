//! Whose records move with whom: the accounts a connection has shown it has (kernel/account_proof),
//! and what is made of a set of records when that is not every account. Pure.

use super::books::only;
use super::ports::store_error;
use super::Refusal;
use crate::kernel::revfs_seed::FileKeys;
use citadel_internal_service_types::{AccountRecord, AccountRecordKey};
use std::collections::BTreeSet;

/// The accounts a request reaches.
#[derive(Debug, Clone)]
pub(crate) enum Reach {
    /// The page's own agent, whose only client is the page.
    Every,
    Shown(BTreeSet<u64>),
    /// The same on an agent that does not know whose program asks. What is of every account at once
    /// needs more there: with no account held, showing every one of them shows nothing.
    ShownByAnyone {
        cids: BTreeSet<u64>,
        /// The identity was opened with its passphrase on this connection.
        opened_the_identity: bool,
    },
}

impl Reach {
    pub(super) fn has(&self, cid: u64) -> bool {
        match self {
            Self::Every => true,
            Self::Shown(cids) | Self::ShownByAnyone { cids, .. } => cids.contains(&cid),
        }
    }

    /// Whether an answer may name account `cid` as one it does not carry.
    pub(super) fn may_name(&self, cid: u64) -> bool {
        match self {
            Self::Every | Self::Shown(_) => true,
            Self::ShownByAnyone { .. } => self.has(cid),
        }
    }

    /// Whether `key`, a record of every account in `held` at once, is lent.
    fn has_what_is_of_all(&self, key: AccountRecordKey, held: &BTreeSet<u64>) -> bool {
        held.iter().all(|cid| self.has(*cid))
            && match self {
                Self::Every | Self::Shown(_) => true,
                Self::ShownByAnyone {
                    opened_the_identity,
                    ..
                } => match key {
                    AccountRecordKey::Identity => *opened_the_identity,
                    _ => !held.is_empty(),
                },
            }
    }
}

/// `records` as they are lent, and the accounts of `held` that are kept back: `held` is every
/// account here, also one that does not read. A removal goes to everyone: nobody can show an
/// account that is gone, and it says no more than its number.
pub(super) fn narrowed(
    records: Vec<AccountRecord>,
    held: &BTreeSet<u64>,
    reach: &Reach,
) -> Result<(Vec<AccountRecord>, Vec<u64>), Refusal> {
    if matches!(reach, Reach::Every) {
        return Ok((records, Vec::new()));
    }
    let kept_back: Vec<u64> = held
        .iter()
        .copied()
        .filter(|cid| !reach.has(*cid))
        .collect();
    let mut lent = Vec::new();
    for record in records {
        let bytes = match record.key {
            AccountRecordKey::Account { cid }
            | AccountRecordKey::MailboxKey { cid }
            | AccountRecordKey::KeptSession { cid } => {
                let removal = record.bytes.is_none() && !kept_back.contains(&cid);
                match removal || reach.has(cid) {
                    true => record.bytes,
                    false => continue,
                }
            }
            AccountRecordKey::RevfsVault
            | AccountRecordKey::Identity
            | AccountRecordKey::PageValues => match reach.has_what_is_of_all(record.key, held) {
                true => record.bytes,
                false => continue,
            },
            AccountRecordKey::PeerPins | AccountRecordKey::DeviceStandings => record
                .bytes
                .map(|book| only(record.key, &book, |cid| reach.has(cid)))
                .transpose()
                .map_err(store_error)?,
            AccountRecordKey::FileKeys => record
                .bytes
                .map(|keys| only_keys(&keys, |cid| reach.has(cid)))
                .transpose()
                .map_err(store_error)?,
        };
        lent.push(AccountRecord { bytes, ..record });
    }
    Ok((lent, kept_back))
}

pub(super) fn only_keys(bytes: &[u8], of: impl Fn(u64) -> bool) -> Result<Vec<u8>, String> {
    let keys = FileKeys::decode(bytes)?.only(of);
    keys.encode().map(|bytes| bytes.to_vec())
}

#[cfg(test)]
#[path = "reach_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "left_out_tests.rs"]
mod left_out_tests;
