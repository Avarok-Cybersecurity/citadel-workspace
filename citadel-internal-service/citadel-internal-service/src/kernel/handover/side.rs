//! One agent's half of a handover: export, import, and the lease, over its record ports and its
//! manifest (docs/AGENT-HANDOVER.md §2-4). The rules are manifest.rs and lease.rs; this applies
//! them to stored records in the order that keeps a refused step from writing anything.

use super::lease;
use super::manifest::Manifest;
use super::manifest_store::ManifestStore;
use super::ports::{store_error, RecordPort, Stored};
use super::reach::{narrowed, Reach};
use super::Refusal;
#[cfg(test)]
use citadel_internal_service_types::LeaseIntent;
use citadel_internal_service_types::{
    AccountRecordKey, AccountRecords, HandoverRefusal, LeaseHolder, WriterLease,
};
use citadel_sdk::logging::{info, warn};
use std::collections::BTreeSet;
use std::sync::Arc;

/// The account a record is of; `None` for one of the agent as a whole.
fn account_of(key: AccountRecordKey) -> Option<u64> {
    match key {
        AccountRecordKey::Account { cid }
        | AccountRecordKey::KeptSession { cid }
        | AccountRecordKey::MailboxKey { cid } => Some(cid),
        _ => None,
    }
}

/// The accounts with a record among `stored`.
pub(super) fn accounts_among(stored: &Stored) -> impl Iterator<Item = u64> + '_ {
    stored.keys().filter_map(|key| match key {
        AccountRecordKey::Account { cid } => Some(*cid),
        _ => None,
    })
}

pub(crate) struct Given {
    pub records: AccountRecords,
    /// The accounts in none of them, for a reason of their own (unreadable.rs, roots_port.rs).
    pub left_out: Vec<u64>,
    /// The accounts in none of them because the asker has not shown it has them.
    pub not_proved: Vec<u64>,
}

pub(crate) struct HandoverSide {
    pub me: LeaseHolder,
    pub ports: Vec<Arc<dyn RecordPort>>,
    pub manifest: Arc<dyn ManifestStore>,
}

impl HandoverSide {
    /// Removes every record of account `cid` this side's ports hold, as importing its removal
    /// does: its account file (with what it received and what was said in it), its mailbox key and
    /// its kept session. The next mirror stamps the removal, so a standby removes it too.
    pub(crate) async fn remove_account(&self, cid: u64) -> Result<(), Refusal> {
        let keys = [
            AccountRecordKey::Account { cid },
            AccountRecordKey::MailboxKey { cid },
            AccountRecordKey::KeptSession { cid },
        ];
        for key in keys {
            for port in self.ports.iter().filter(|port| port.owns(key)) {
                let _left = port.write(key, None).await?;
            }
        }
        Ok(())
    }

    pub(super) async fn manifest(&self) -> Result<Manifest, Refusal> {
        match self.manifest.load().await.map_err(store_error)? {
            Some(bytes) => serde_json::from_slice(&bytes).map_err(store_error),
            None => Ok(Manifest::default()),
        }
    }

    /// Without a stamp of the file keys: version 0.15.39 reads no list that names them, and one it
    /// wrote says nothing of them. They are only ever added, so none is needed (`note_file_keys`).
    pub(super) async fn save(&self, manifest: &Manifest) -> Result<(), Refusal> {
        let mut kept = manifest.clone();
        kept.forget(AccountRecordKey::FileKeys);
        let bytes = serde_json::to_vec(&kept).map_err(store_error)?;
        self.manifest.save(bytes).await.map_err(store_error)
    }

    pub(super) async fn stored(&self) -> Result<Stored, Refusal> {
        let mut all = Stored::new();
        for port in &self.ports {
            all.extend(port.stored().await?);
        }
        Ok(all)
    }

    pub(super) async fn may_be_behind(&self) -> Result<(), Refusal> {
        for port in &self.ports {
            port.may_be_behind().await?;
        }
        Ok(())
    }

    /// The installed agent starts. Where its lease ran out while it was away, a browser may have
    /// taken the accounts over, and no one may come to say so before they sign in here. One whose
    /// lease cannot be read may have been away too.
    pub(crate) async fn was_away(&self, now_ms: u64) -> Result<(), Refusal> {
        let away = match self.lease().await {
            Ok(lease) => {
                lease.is_some_and(|held| held.holder != self.me || held.expires_at_ms <= now_ms)
            }
            Err(_unreadable) => true,
        };
        match away {
            true => self.may_be_behind().await,
            false => Ok(()),
        }
    }

    pub(crate) async fn lease(&self) -> Result<Option<WriterLease>, Refusal> {
        Ok(self.manifest().await?.lease)
    }

    /// Every record stamped, with the lease, extended by `renew_for_ms` when this agent holds it,
    /// and the accounts left out of them, each named in the log with the reason. Of those, what
    /// `reach` has.
    pub(crate) async fn give(
        &self,
        renew_for_ms: Option<u64>,
        now_ms: u64,
        reach: &Reach,
    ) -> Result<Given, Refusal> {
        let mut manifest = self.manifest().await?;
        if let Some(ttl) = renew_for_ms {
            if let Some(renewed) = lease::renew(manifest.lease, self.me, now_ms, ttl) {
                manifest.lease = Some(renewed);
            }
        }
        let mut left_out = self.before_lending(&mut manifest).await?;
        let mut stored = self.stored().await?;
        for port in &self.ports {
            left_out.extend(port.unreadable());
        }
        // Every account that is here in any state: what is of all of them is lent with all shown.
        let running = self.ports.iter().flat_map(|port| port.signed_in());
        let held: BTreeSet<u64> = accounts_among(&stored)
            .chain(left_out.iter().copied())
            .chain(running)
            .collect();
        stored.retain(|key, _| account_of(*key).is_none_or(|cid| !left_out.contains(&cid)));
        manifest.note_file_keys(self.me, &stored);
        let has_page_values = stored.contains_key(&AccountRecordKey::PageValues);
        let lost = |key: AccountRecordKey| {
            account_of(key).is_some_and(|cid| left_out.contains(&cid)) || self.lost(key)
        };
        let records = manifest.stamp_for_export(self.me, stored, &lost)?;
        self.save(&manifest).await?;
        let given = |key| records.iter().any(|record| record.key == key);
        if has_page_values && !given(AccountRecordKey::PageValues) {
            info!(target: "citadel", "[HANDOVER] PageValues are left out: they are not as they were stamped, and this agent is not the writer");
        }
        // Unrenewed, it is to be taken by the other agent, which goes on from it. Should this one
        // have to go on after all, the other may have begun.
        let handed = renew_for_ms.is_none() && self.me == LeaseHolder::InPageAgent;
        if handed && manifest.lease.is_some_and(|held| held.holder == self.me) {
            self.may_be_behind().await?;
        }
        let (records, mut not_proved) = narrowed(records, &held, reach)?;
        not_proved.retain(|cid| !left_out.contains(cid) && reach.may_name(*cid));
        left_out.retain(|cid| reach.may_name(*cid));
        Ok(Given {
            records: AccountRecords {
                lease: manifest.lease,
                records,
            },
            left_out: left_out.into_iter().collect(),
            not_proved,
        })
    }

    /// Nothing is lent while an account's recovery roots are sealed under a key another agent may
    /// hold (roots_port.rs). The mark that the vault left goes once that is done.
    async fn before_lending(&self, manifest: &mut Manifest) -> Result<BTreeSet<u64>, Refusal> {
        let vault_left = manifest.has(AccountRecordKey::RevfsVault);
        let mut left_out = BTreeSet::new();
        for port in &self.ports {
            let Some(unopened) = port.before_lending(vault_left).await? else {
                continue;
            };
            manifest.forget(AccountRecordKey::RevfsVault);
            for (cid, why) in unopened {
                warn!(target: "citadel", "[HANDOVER] account {cid} is left out of this copy: {why}");
                let _new = left_out.insert(cid);
            }
        }
        Ok(left_out)
    }

    /// This agent starts as the writer by itself (the in-page agent, active). Refused while the
    /// other agent's lease is unexpired.
    pub(crate) async fn claim(&self, now_ms: u64, ttl_ms: u64) -> Result<WriterLease, Refusal> {
        let mut manifest = self.manifest().await?;
        let others = manifest.lease.is_some_and(|held| held.holder != self.me);
        let lease = lease::claim(manifest.lease, self.me, now_ms, ttl_ms).map_err(|held| {
            (
                HandoverRefusal::LeaseHeld,
                format!(
                    "the {:?} holds the writer lease until {}",
                    held.holder, held.expires_at_ms
                ),
            )
        })?;
        // First: once the lease is saved, nothing says any more whose the accounts were.
        if others {
            self.may_be_behind().await?;
        }
        manifest.lease = Some(lease);
        self.save(&manifest).await?;
        Ok(lease)
    }
}

#[cfg(test)]
#[path = "side_tests.rs"]
pub(super) mod tests;

#[cfg(test)]
#[path = "first_write_cut_short_tests.rs"]
mod first_write_cut_short_tests;

#[cfg(test)]
#[path = "lost_answer_tests.rs"]
mod lost_answer_tests;

#[cfg(test)]
#[path = "went_on_alone_tests.rs"]
mod went_on_alone_tests;

#[cfg(test)]
#[path = "restart_tests.rs"]
mod restart_tests;

#[cfg(test)]
#[path = "poisoned_record_tests.rs"]
mod poisoned_record_tests;

#[cfg(test)]
#[path = "manifest_read_by_0_15_39_tests.rs"]
mod read_by_0_15_39;
