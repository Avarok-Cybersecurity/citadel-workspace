//! What a browser gives an installed agent that restarted: the kept sessions, which that agent has
//! in memory alone. It signs each in with its own account record, from its own disk, so nothing
//! else the browser holds is sent, read or compared. Its notes of deleted accounts go beside them
//! (removals.rs).

use super::manifest::digest;
use super::ports::Stored;
use super::reach::Reach;
use super::side::{Given, HandoverSide};
use super::Refusal;
use citadel_internal_service_types::{AccountRecordKey, AccountRecords, LeaseHolder};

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
        let mut manifest = self.manifest().await?;
        let follows = manifest.lease.is_some_and(|held| held.holder != self.me);
        if self.me != LeaseHolder::InPageAgent || !follows {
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
        let mut stored = Stored::new();
        for port in &self.ports {
            if port.owns(AccountRecordKey::KeptSession { cid: 0 }) {
                stored.extend(port.stored().await?);
            }
        }
        let records = sessions.stamp_for_export(self.me, stored, &|key| self.lost(key))?;
        for record in &records {
            manifest.written(
                record.key,
                record.generation,
                digest(record.bytes.as_deref()),
            );
        }
        self.save(&manifest).await?;
        Ok(Given {
            records: AccountRecords {
                lease: manifest.lease,
                records,
                removed: None,
                settled: None,
            },
            left_out: Vec::new(),
            not_proved: Vec::new(),
        })
    }
}

#[cfg(test)]
#[path = "side_sessions_tests.rs"]
mod tests;
