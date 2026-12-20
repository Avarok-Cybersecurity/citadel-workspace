//! One agent's half of a handover: export, import, and the lease, over its record ports and its
//! manifest (docs/AGENT-HANDOVER.md §2-4). The rules are manifest.rs and lease.rs; this applies
//! them to stored records in the order that keeps a refused step from writing anything.

use super::lease;
use super::manifest::{Manifest, TwoWriters};
use super::manifest_store::ManifestStore;
use super::ports::{store_error, RecordPort, Stored};
use super::Refusal;
use citadel_internal_service_types::{
    AccountRecordKey, AccountRecords, HandoverRefusal, LeaseHolder, LeaseIntent, WriterLease,
};
use std::sync::Arc;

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

    pub(super) async fn save(&self, manifest: &Manifest) -> Result<(), Refusal> {
        let bytes = serde_json::to_vec(manifest).map_err(store_error)?;
        self.manifest.save(bytes).await.map_err(store_error)
    }

    pub(super) async fn stored(&self) -> Result<Stored, Refusal> {
        let mut all = Stored::new();
        for port in &self.ports {
            all.extend(port.stored().await?);
        }
        Ok(all)
    }

    async fn may_be_behind(&self) -> Result<(), Refusal> {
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

    /// Every record stamped, with the lease, extended by `renew_for_ms` when this agent holds it.
    pub(crate) async fn export(
        &self,
        renew_for_ms: Option<u64>,
        now_ms: u64,
    ) -> Result<AccountRecords, Refusal> {
        let mut manifest = self.manifest().await?;
        if let Some(ttl) = renew_for_ms {
            if let Some(renewed) = lease::renew(manifest.lease, self.me, now_ms, ttl) {
                manifest.lease = Some(renewed);
            }
        }
        let lost = |key: AccountRecordKey| {
            self.ports
                .iter()
                .any(|port| port.owns(key) && port.lost_with_a_restart(key))
        };
        let records = manifest
            .stamp_for_export(self.me, self.stored().await?, &lost)
            .map_err(|TwoWriters(key)| {
                (
                    HandoverRefusal::TwoWriters,
                    format!("{key:?} changed on an agent that does not hold the writer lease"),
                )
            })?;
        self.save(&manifest).await?;
        // Unrenewed, it is to be taken by the other agent, which goes on from it. Should this one
        // have to go on after all, the other may have begun.
        let handed = renew_for_ms.is_none() && self.me == LeaseHolder::InPageAgent;
        if handed && manifest.lease.is_some_and(|held| held.holder == self.me) {
            self.may_be_behind().await?;
        }
        Ok(AccountRecords {
            lease: manifest.lease,
            records,
        })
    }

    /// Writes what is newer and takes or follows the lease. The lease is decided first, so a
    /// refused one writes nothing. A mirror saves what it could write, then answers the refusal.
    pub(crate) async fn import(
        &self,
        incoming: AccountRecords,
        intent: LeaseIntent,
        now_ms: u64,
    ) -> Result<
        (
            WriterLease,
            Vec<citadel_internal_service_types::AccountRecordKey>,
        ),
        Refusal,
    > {
        let mut manifest = self.manifest().await?;
        let others = incoming.lease.is_some_and(|given| given.holder != self.me);
        let taken = others && matches!(intent, LeaseIntent::TakeLease { .. });
        let lease = match intent {
            LeaseIntent::TakeLease { ttl_ms } => {
                lease::hand_over(manifest.lease, incoming.lease, self.me, now_ms, ttl_ms)
            }
            LeaseIntent::FollowLease => {
                let writer = incoming.lease.ok_or((
                    HandoverRefusal::NoLeaseToFollow,
                    "a mirror carries the writer's lease".to_string(),
                ))?;
                lease::follow(manifest.lease, writer).map_err(|held| {
                    (
                        HandoverRefusal::LeaseHeld,
                        format!(
                            "this agent knows a lease of generation {} it cannot follow past",
                            held.generation
                        ),
                    )
                })?
            }
        };
        // A mirror goes on past a record this side cannot write: the rest land, the lease is
        // followed, and the refusal names the record, which the next mirror tries again. Stopping
        // there froze every later record and the lease for good (poisoned_record_tests.rs).
        let mirror = matches!(intent, LeaseIntent::FollowLease);
        let (mut written, mut unwritten) = (Vec::new(), Vec::new());
        let stored = self.stored().await?;
        manifest.note_own_changes(self.me, &stored);
        let mut newer = manifest.newer(&incoming.records, &stored);
        newer.sort_by_key(|record| record.key);
        let total = newer.len();
        for record in newer {
            let Some(port) = self.ports.iter().find(|port| port.owns(record.key)) else {
                continue;
            };
            match port.write(record.key, record.bytes.clone()).await {
                Ok(stored) => {
                    manifest.written(record.key, record.generation, stored);
                    written.push(record.key);
                }
                // A hand-over is all or nothing: cut short, it is made again.
                Err(refused) if !mirror => return Err(refused),
                Err((reason, why)) => unwritten.push((record.key, reason, why)),
            }
        }
        // After the records, which replace what is in an account, and before the lease: a hand-over
        // cut short is made again.
        if taken {
            self.may_be_behind().await?;
        }
        manifest.lease = Some(lease);
        self.save(&manifest).await?;
        match unwritten.first() {
            None => Ok((lease, written)),
            Some((key, reason, why)) => Err((
                *reason,
                format!(
                    "{} of {total} mirrored record(s) could not be written, first {key:?}: {why}",
                    unwritten.len()
                ),
            )),
        }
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
