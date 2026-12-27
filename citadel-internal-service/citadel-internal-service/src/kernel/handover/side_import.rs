//! What one side takes of the other's records, and the lease it takes or follows with them.

use super::following::following;
use super::manifest::{digest, Manifest};
use super::ports::RecordPort;
use super::reach::Reach;
use super::side::HandoverSide;
use super::take_rules::Refused;
use super::vault_drop::Copy;
use super::{lease, Refusal};
use citadel_internal_service_types::{
    AccountRecord, AccountRecordKey, AccountRecords, HandoverRefusal, LeaseHolder, LeaseIntent,
    WriterLease,
};
use citadel_sdk::logging::warn;
use std::collections::BTreeSet;
use std::sync::Arc;

/// What an import did.
#[derive(Debug)]
pub(crate) struct TakenIn {
    pub lease: WriterLease,
    pub written: Vec<AccountRecordKey>,
    /// Every account held after it.
    pub holds: Vec<u64>,
    /// The accounts this agent kept its own copy of (`RecordPort::keeps_own`).
    pub kept_own: Vec<u64>,
}

impl HandoverSide {
    fn lease_after(
        &self,
        known: Option<WriterLease>,
        incoming: Option<WriterLease>,
        intent: LeaseIntent,
        now_ms: u64,
    ) -> Result<WriterLease, Refusal> {
        if let Some(given) = incoming.filter(|given| !lease::possible(*given, now_ms)) {
            return Err((
                HandoverRefusal::Store,
                format!(
                    "no agent here can hold a lease of generation {}",
                    given.generation
                ),
            ));
        }
        let ttl_ms = match intent {
            LeaseIntent::TakeLease { ttl_ms } => ttl_ms,
            // It gives its accounts to no one, so there is no writer for it to follow, and following
            // one would have it take that one's word for them (take_rules.rs).
            LeaseIntent::FollowLease if self.me == LeaseHolder::InstalledAgent => {
                return Err((
                    HandoverRefusal::LeaseHeld,
                    "the installed agent follows no other agent".to_string(),
                ));
            }
            LeaseIntent::FollowLease => {
                let writer = incoming.ok_or((
                    HandoverRefusal::NoLeaseToFollow,
                    "a mirror carries the writer's lease".to_string(),
                ))?;
                return lease::follow(known, writer).map_err(|held| {
                    (
                        HandoverRefusal::LeaseHeld,
                        format!(
                            "this agent knows a lease of generation {} it cannot follow past",
                            held.generation
                        ),
                    )
                });
            }
        };
        Ok(lease::hand_over(known, incoming, self.me, now_ms, ttl_ms))
    }

    /// Writes what is newer (keeping an older record's unsent messages) and takes or follows the
    /// lease, decided first, so a refused one writes nothing. A mirror saves what it could write.
    pub(crate) async fn take_in(
        &self,
        incoming: AccountRecords,
        intent: LeaseIntent,
        now_ms: u64,
        reach: &Reach,
    ) -> Result<TakenIn, Refused> {
        let mut manifest = self.manifest().await?;
        let others = incoming.lease.is_some_and(|given| given.holder != self.me);
        // A mirror goes on past a record it cannot write: the rest land, the lease is followed, and
        // the refusal names it for the next. Stopping froze both for good (poisoned_record_tests.rs).
        let mirror = matches!(intent, LeaseIntent::FollowLease);
        let lease = self.lease_after(manifest.lease, incoming.lease, intent, now_ms)?;
        let adds = self.me == LeaseHolder::InstalledAgent;
        let stored = self.stored().await?;
        let known = self
            .known(&manifest, &incoming.records, &stored, reach)
            .await?;
        let shown = &known.shown;
        self.note_own_changes(&mut manifest, &stored);
        let mut written = match adds {
            true => {
                self.add_keys(&mut manifest, &incoming.records, shown)
                    .await?
            }
            false => Vec::new(),
        };
        let mut newer = manifest.newer(&incoming.records, &stored);
        newer.sort_by_key(|record| record.key);
        let chosen = match adds {
            true => self.choose(&manifest, &stored, &newer, &known, now_ms)?,
            false => following(&manifest, &incoming.records, &stored, newer)?,
        };
        self.keep_superseded(&manifest, &incoming, mirror, shown)
            .await?;
        self.keep_unsent(&chosen, shown).await?;
        let kept = chosen.keep.iter();
        kept.for_each(|one| manifest.forget(one.key));
        let total = chosen.write.len();
        let (mut unwritten, mut kept_own) = (Vec::new(), chosen.unreadable);
        for record in &chosen.write {
            let Some(port) = self.port(record.key) else {
                continue;
            };
            if let Some(why) = keeps_own(port, record).await {
                // Mirrors come every few seconds: the browser says it once (roots_port.rs `say`).
                if !mirror {
                    warn!(target: "citadel", "[HANDOVER] {:?} is not replaced here: {why}", record.key);
                }
                if let AccountRecordKey::Account { cid } = record.key {
                    kept_own.push(cid);
                }
                continue;
            }
            let account = matches!(record.key, AccountRecordKey::Account { .. });
            let wrote = match &record.bytes {
                Some(bytes) if account && adds && !stored.contains_key(&record.key) => {
                    port.write_new(record.key, bytes.clone()).await
                }
                bytes => port.write(record.key, bytes.clone()).await,
            };
            match wrote {
                Ok(stored) => {
                    let sent = chosen.sent.get(&record.key).copied();
                    manifest.written(record.key, record.generation, sent.unwrap_or(stored));
                    written.push(record.key);
                }
                // A hand-over is all or nothing: cut short, it is made again.
                Err(refused) if !mirror => return Err(Refused::of(record.key, refused)),
                Err((reason, why)) => unwritten.push((record.key, reason, why)),
            }
        }
        // After the records, which replace what is in an account, and before the lease: a hand-over
        // cut short is made again.
        if others && !mirror {
            self.may_be_behind().await?;
        }
        manifest.lease = Some(lease);
        manifest.ended_under(lease, &known.wrote, &stored);
        if !chosen.keep.is_empty() {
            self.note_own_changes(&mut manifest, &self.stored().await?);
        }
        if mirror {
            let copy = Copy {
                from_the_writer: lease.holder != self.me,
                complete: unwritten.is_empty(),
                accounts: accounts_in(&incoming.records),
            };
            manifest.note_kept(&stored);
            self.follow_up(&mut manifest, &copy).await?;
        }
        self.save(&manifest).await?;
        if let Some((key, reason, why)) = unwritten.first() {
            return Err((
                *reason,
                format!(
                    "{} of {total} mirrored record(s) could not be written, first {key:?}: {why}",
                    unwritten.len()
                ),
            )
                .into());
        }
        let mut holds = Vec::new();
        for port in &self.ports {
            holds.extend(port.accounts().await?);
        }
        holds.sort_unstable();
        Ok(TakenIn {
            lease,
            written,
            holds,
            kept_own,
        })
    }

    /// Lets the vault go where that is safe, and settles the file keys, which a follower merges:
    /// left as they were sent, the difference would pass for a change made here.
    async fn follow_up(&self, manifest: &mut Manifest, copy: &Copy) -> Result<(), Refusal> {
        for port in &self.ports {
            port.taken_in(copy).await?;
        }
        if let Some(port) = self.port(AccountRecordKey::FileKeys) {
            let held = port.stored().await?;
            let bytes = held.get(&AccountRecordKey::FileKeys);
            manifest.settle(AccountRecordKey::FileKeys, digest(bytes.map(Vec::as_slice)));
        }
        Ok(())
    }
}

async fn keeps_own(port: &Arc<dyn RecordPort>, record: &AccountRecord) -> Option<String> {
    port.keeps_own(record.key, record.bytes.as_deref()?).await
}

fn accounts_in(records: &[AccountRecord]) -> BTreeSet<u64> {
    records
        .iter()
        .filter(|record| record.bytes.is_some())
        .filter_map(|record| match record.key {
            AccountRecordKey::Account { cid } => Some(cid),
            _ => None,
        })
        .collect()
}

#[cfg(test)]
impl HandoverSide {
    pub(crate) async fn import(
        &self,
        incoming: AccountRecords,
        intent: LeaseIntent,
        now_ms: u64,
    ) -> Result<(WriterLease, Vec<AccountRecordKey>), Refusal> {
        let taken = self.take_in(incoming, intent, now_ms, &Reach::Every).await;
        let taken = taken.map_err(|refused| refused.refusal)?;
        Ok((taken.lease, taken.written))
    }

    pub(crate) async fn export(
        &self,
        renew_for_ms: Option<u64>,
        now_ms: u64,
    ) -> Result<AccountRecords, Refusal> {
        Ok(self
            .give(renew_for_ms, now_ms, &Reach::Every)
            .await?
            .records)
    }
}

#[cfg(test)]
#[path = "take_in_tests.rs"]
mod tests;
