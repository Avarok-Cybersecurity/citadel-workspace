//! A copy of an account that was removed, in what the other agent gives: it is not taken, and
//! neither are its file keys. Another account may have its number since, so the two are told apart
//! by their signing keys.

use super::reach::only_keys;
use super::removals::RemovedAccounts;
use super::same_account::signing_key;
use crate::kernel::revfs_seed::FileKeys;
use citadel_internal_service_types::{AccountRecordKey, AccountRecords};
use citadel_sdk::logging::{info, warn};
use citadel_sdk::prelude::Ratchet;
use std::collections::BTreeSet;

/// The account a record is of, where it is of one.
pub(crate) fn of(key: AccountRecordKey) -> Option<u64> {
    match key {
        AccountRecordKey::Account { cid }
        | AccountRecordKey::MailboxKey { cid }
        | AccountRecordKey::KeptSession { cid } => Some(cid),
        _ => None,
    }
}

pub(super) fn held_in(records: &AccountRecords, key: AccountRecordKey) -> Option<&[u8]> {
    let record = records.records.iter().find(|record| record.key == key)?;
    record.bytes.as_deref()
}

impl RemovedAccounts {
    /// Decided before the records are compared with what has the number here. File keys that come
    /// without an account are left out where one of that number was removed.
    pub(crate) async fn leave_out<R: Ratchet>(&self, records: &mut AccountRecords) {
        let keys = held_in(records, AccountRecordKey::FileKeys).map(FileKeys::decode);
        let with_keys = keys.and_then(Result::ok);
        let mut named: BTreeSet<u64> = with_keys.iter().flat_map(FileKeys::accounts).collect();
        named.extend(records.records.iter().filter_map(|record| of(record.key)));
        let (mut copies, mut without) = (BTreeSet::new(), BTreeSet::new());
        for cid in named {
            match self.is_a_removed_one::<R>(records, cid).await {
                Ok(Some(true)) => {
                    info!(target: "citadel", "[HANDOVER] account {cid}: the copy is of one that was removed, and is not taken");
                    let _new = copies.insert(cid);
                }
                Ok(None) => {
                    let _new = without.insert(cid);
                }
                Ok(Some(false)) => {}
                Err(why) => {
                    warn!(target: "citadel", "[HANDOVER] account {cid}: whether it was removed is not known: {why}")
                }
            }
        }
        (records.records).retain(|record| of(record.key).is_none_or(|cid| !copies.contains(&cid)));
        let gone = |cid| copies.contains(&cid) || without.contains(&cid);
        if !with_keys.is_some_and(|keys| keys.accounts().any(gone)) {
            return;
        }
        for record in &mut records.records {
            if let (AccountRecordKey::FileKeys, Some(bytes)) = (record.key, &mut record.bytes) {
                match only_keys(bytes, |cid| !gone(cid)) {
                    Ok(kept) => *bytes = kept,
                    Err(why) => warn!(target: "citadel", "[HANDOVER] {why}"),
                }
            }
        }
    }

    /// `None`: one of that number was removed, and the copy has no account of it.
    async fn is_a_removed_one<R: Ratchet>(
        &self,
        records: &AccountRecords,
        cid: u64,
    ) -> Result<Option<bool>, String> {
        if !self.ended(cid, None).await? {
            return Ok(Some(false));
        }
        let Some(bytes) = held_in(records, AccountRecordKey::Account { cid }) else {
            return Ok(None);
        };
        match signing_key::<R>(bytes) {
            Ok(Some(key)) => self.ended(cid, Some(&key)).await.map(Some),
            _ => Ok(Some(false)),
        }
    }
}
