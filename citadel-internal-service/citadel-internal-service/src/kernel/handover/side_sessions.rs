//! What a page gives an installed agent that restarted: the kept sessions, which that agent has
//! in memory alone. The page has them from its browser's own agent, or, where the browser never
//! ran one, from the installed agent itself, which lends each to whoever signed in to it. It signs each in with its own account record, from its own disk, so nothing
//! else the browser holds is sent, read or compared. Its notes of deleted accounts go beside them
//! (removals.rs).

use super::lease::writing_generation;
use super::manifest::digest;
use super::ports::Stored;
use super::reach::Reach;
use super::side::{account_of, Given, HandoverSide};
use super::Refusal;
use citadel_internal_service_types::{
    AccountRecord, AccountRecordKey, AccountRecords, LeaseHolder, RecordGeneration, WriterLease,
};

fn is_session(key: AccountRecordKey) -> bool {
    matches!(key, AccountRecordKey::KeptSession { .. })
}

impl HandoverSide {
    /// Each kept session as it was stamped, with the lease. A browser that is the writer has
    /// changes the agent lacks and gives as in a full hand-over, sessions alone.
    ///
    /// The browser that follows gives every session it has: its agent serves this page alone, whose
    /// reach is `Every` (requests/handover.rs). A narrower reach would have to be applied here.
    pub(crate) async fn give_kept_sessions(
        &self,
        now_ms: u64,
        reach: &Reach,
    ) -> Result<Given, Refusal> {
        if self.me == LeaseHolder::InstalledAgent {
            return self.lend_kept_sessions(reach).await;
        }
        let mut manifest = self.manifest().await?;
        let follows = manifest.lease.is_some_and(|held| held.holder != self.me);
        if !follows {
            let mut given = self.give(None, now_ms, reach).await?;
            given
                .records
                .records
                .retain(|record| is_session(record.key));
            return Ok(given);
        }
        let mut sessions = manifest.clone();
        let others = manifest
            .stamps()
            .into_keys()
            .filter(|key| !is_session(*key));
        others.for_each(|key| sessions.forget(key));
        let stored = self.stored_sessions().await?;
        let records = sessions.stamp_for_export(self.me, stored, &|key| self.lost(key))?;
        for record in &records {
            manifest.written(
                record.key,
                record.generation,
                digest(record.bytes.as_deref()),
            );
        }
        self.save(&manifest).await?;
        Ok(only(manifest.lease, records))
    }

    /// The sessions that run here, of the accounts `reach` has. Nothing else is read or stamped,
    /// and no lease is taken or renewed: the accounts stay where they are. While a browser's agent
    /// is the writer, a session keeps the generation it had, so what that agent writes is newer.
    async fn lend_kept_sessions(&self, reach: &Reach) -> Result<Given, Refusal> {
        let mut manifest = self.manifest().await?;
        let mut stored = self.stored_sessions().await?;
        stored.retain(|key, _| account_of(*key).is_some_and(|cid| reach.has(cid)));
        let records = match writing_generation(manifest.lease, self.me) {
            Some(_) => {
                let mut sessions = manifest.clone();
                let others = manifest.stamps().into_keys();
                let others = others.filter(|key| !stored.contains_key(key));
                others.for_each(|key| sessions.forget(key));
                sessions.stamp_for_export(self.me, stored, &|_| false)?
            }
            None => {
                let stamps = manifest.stamps();
                let last = |key| stamps.get(&key).map(|stamp| stamp.generation);
                let as_stamped = stored.into_iter().map(|(key, bytes)| AccountRecord {
                    key,
                    generation: last(key).unwrap_or(RecordGeneration { lease: 0, seq: 0 }),
                    bytes: Some(bytes),
                });
                as_stamped.collect()
            }
        };
        for record in &records {
            let now = digest(record.bytes.as_deref());
            manifest.written(record.key, record.generation, now);
        }
        self.save(&manifest).await?;
        Ok(only(manifest.lease, records))
    }

    async fn stored_sessions(&self) -> Result<Stored, Refusal> {
        let mut stored = Stored::new();
        for port in &self.ports {
            if port.owns(AccountRecordKey::KeptSession { cid: 0 }) {
                stored.extend(port.stored().await?);
            }
        }
        Ok(stored)
    }
}

fn only(lease: Option<WriterLease>, records: Vec<AccountRecord>) -> Given {
    Given {
        records: AccountRecords {
            lease,
            records,
            removed: None,
            settled: None,
            another: None,
        },
        left_out: Vec::new(),
        not_proved: Vec::new(),
    }
}

#[cfg(test)]
#[path = "side_sessions_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "side_sessions_lent_tests.rs"]
mod lent_tests;
