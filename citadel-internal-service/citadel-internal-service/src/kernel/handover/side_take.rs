//! The installed agent's part of an import: what it always adds, and its choice among the rest
//! (take_rules.rs) with what it keeps of the records it does not choose.

use super::manifest::{digest, Manifest};
use super::ports::{store_error, RecordPort, Stored};
use super::reach::{only_keys, Reach};
use super::side::{accounts_among, HandoverSide};
use super::take_rules::{taking, Here, Refused, Taking};
use super::Refusal;
use citadel_internal_service_types::{AccountRecord, AccountRecordKey};
use std::collections::BTreeSet;
use std::sync::Arc;

/// The installed agent adds these to what it holds whatever their generation says: a browser that
/// has a vault key or a file key of an account may be the only one that does.
fn always_added(key: AccountRecordKey) -> bool {
    matches!(
        key,
        AccountRecordKey::RevfsVault | AccountRecordKey::FileKeys
    )
}

impl HandoverSide {
    /// The accounts the records come from someone who has: `reach` has them, the record here is the
    /// same or has the same signing key, which only a copy of the account holds, or there is none
    /// here and nothing says it is another's (recognised.rs).
    pub(super) fn shown(
        &self,
        reach: &Reach,
        records: &[AccountRecord],
        stored: &Stored,
        unreadable: &BTreeSet<u64>,
    ) -> BTreeSet<u64> {
        let held = accounts_among(stored).chain(unreadable.iter().copied());
        let mut shown: BTreeSet<u64> = held.filter(|cid| reach.has(*cid)).collect();
        for record in records {
            let (AccountRecordKey::Account { cid }, Some(theirs)) = (record.key, &record.bytes)
            else {
                continue;
            };
            let same = match (stored.get(&record.key), self.port(record.key)) {
                (Some(own), Some(port)) => own == theirs || port.same_key(own, theirs),
                (None, _) => !unreadable.contains(&cid),
                (Some(_), None) => false,
            };
            if same {
                let _new = shown.insert(cid);
            }
        }
        shown
    }

    pub(super) fn port(&self, key: AccountRecordKey) -> Option<&Arc<dyn RecordPort>> {
        self.ports.iter().find(|port| port.owns(key))
    }

    /// Adds what the installed agent always adds. A ring with this agent's current key in it shows
    /// that the key left: the mark is saved before anything else is done with the records.
    pub(super) async fn add_keys(
        &self,
        manifest: &mut Manifest,
        records: &[AccountRecord],
        shown: &BTreeSet<u64>,
    ) -> Result<Vec<AccountRecordKey>, Refusal> {
        let mut added = Vec::new();
        let mut keys: Vec<&AccountRecord> = records
            .iter()
            .filter(|record| always_added(record.key))
            .collect();
        keys.sort_by_key(|record| record.key);
        for record in keys {
            let (Some(bytes), Some(port)) = (&record.bytes, self.port(record.key)) else {
                continue;
            };
            if port.gave_away(record.key, bytes).await? {
                manifest.written(record.key, record.generation, digest(Some(bytes)));
                self.save(manifest).await?;
            }
            if shown.is_empty() {
                continue;
            }
            // A key of an account nobody has shown could be anybody's, and files would be sealed
            // with it.
            let bytes = match record.key {
                AccountRecordKey::FileKeys => {
                    only_keys(bytes, |cid| shown.contains(&cid)).map_err(store_error)?
                }
                _ => bytes.clone(),
            };
            let _sent = port.write(record.key, Some(bytes)).await?;
            added.push(record.key);
        }
        Ok(added)
    }

    /// The installed agent's choice among the `newer` records (take_rules.rs).
    pub(super) fn choose(
        &self,
        manifest: &Manifest,
        stored: &Stored,
        newer: &[&AccountRecord],
        shown: &BTreeSet<u64>,
        unreadable: &BTreeSet<u64>,
        now_ms: u64,
    ) -> Result<Taking, Refused> {
        let here = Here {
            stored,
            unreadable,
            shown,
            lease: manifest.lease,
            now_ms,
        };
        taking(
            &here,
            newer,
            &|cid, own, theirs| match self.port(AccountRecordKey::Account { cid }) {
                Some(port) => port.same_account(own, theirs),
                None => Err(store_error("this agent holds no accounts")),
            },
        )
    }

    /// Of an account that is not taken, what it still had to send and a root only it has are, from
    /// one of the `shown`, and the record itself is kept beside the account (set_by.rs).
    pub(super) async fn keep_unsent(
        &self,
        chosen: &Taking,
        shown: &BTreeSet<u64>,
    ) -> Result<(), Refusal> {
        for record in &chosen.keep {
            let AccountRecordKey::Account { cid } = record.key else {
                continue;
            };
            let (Some(bytes), Some(port)) = (&record.bytes, self.port(record.key)) else {
                continue;
            };
            if shown.contains(&cid) && !chosen.unreadable.contains(&cid) {
                port.superseded(record.key, bytes.clone()).await?;
                port.passed_over(record.key, bytes).await?;
            }
        }
        Ok(())
    }
}
