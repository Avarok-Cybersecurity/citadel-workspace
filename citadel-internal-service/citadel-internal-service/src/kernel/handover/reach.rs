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
}

impl Reach {
    pub(super) fn has(&self, cid: u64) -> bool {
        match self {
            Self::Every => true,
            Self::Shown(cids) => cids.contains(&cid),
        }
    }
}

/// `records` as they are lent, and the accounts of `held` that are kept back. A removal goes to
/// everyone: nobody can show an account that is gone, and it says no more than its number.
pub(super) fn narrowed(
    records: Vec<AccountRecord>,
    held: &BTreeSet<u64>,
    reach: &Reach,
) -> Result<(Vec<AccountRecord>, Vec<u64>), Refusal> {
    let kept_back: Vec<u64> = held
        .iter()
        .copied()
        .filter(|cid| !reach.has(*cid))
        .collect();
    if kept_back.is_empty() {
        return Ok((records, kept_back));
    }
    let mut lent = Vec::new();
    for record in records {
        let bytes = match record.key {
            AccountRecordKey::Account { cid }
            | AccountRecordKey::MailboxKey { cid }
            | AccountRecordKey::KeptSession { cid } => match kept_back.contains(&cid) {
                true => continue,
                false => record.bytes,
            },
            // Of every account at once, so only with every account.
            AccountRecordKey::RevfsVault
            | AccountRecordKey::Identity
            | AccountRecordKey::PageValues => continue,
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
