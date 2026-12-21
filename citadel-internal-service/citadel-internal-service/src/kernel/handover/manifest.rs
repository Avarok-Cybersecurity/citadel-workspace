//! What one agent knows of its records' generations, and the two rules over it
//! (docs/AGENT-HANDOVER.md §3): the writer stamps what changed, and an import takes what is
//! newer. Pure; the manifest is kept as JSON beside the records (`store.rs`).

use super::lease::writing_generation;
use citadel_internal_service_types::{
    AccountRecord, AccountRecordKey, LeaseHolder, RecordGeneration, WriterLease,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

/// A record's digest, `None` for a removal.
pub(crate) type RecordDigest = Option<[u8; 32]>;

pub(crate) fn digest(bytes: Option<&[u8]>) -> RecordDigest {
    bytes.map(|bytes| Sha256::digest(bytes).into())
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Stamp {
    pub generation: RecordGeneration,
    pub digest: RecordDigest,
}

/// No manifest (an install from before handover) is the empty one: no lease, nothing stamped.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub(crate) struct Manifest {
    pub lease: Option<WriterLease>,
    stamps: Vec<(AccountRecordKey, Stamp)>,
}

/// A record changed on an agent that is not the writer: two agents wrote. Names the record,
/// never its contents.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct TwoWriters(pub AccountRecordKey);

impl Manifest {
    fn stamps(&self) -> BTreeMap<AccountRecordKey, Stamp> {
        self.stamps.iter().copied().collect()
    }

    fn set_stamps(&mut self, stamps: BTreeMap<AccountRecordKey, Stamp>) {
        self.stamps = stamps.into_iter().collect();
    }

    /// Every record as stored now, each with its generation. A record that changed (or
    /// appeared, or went) since it was stamped is stamped anew when `me` is the writer, and
    /// refused when it is not. A removal is kept as a stamp with no digest, so it is exported.
    pub(crate) fn stamp(
        &mut self,
        me: LeaseHolder,
        stored: BTreeMap<AccountRecordKey, Vec<u8>>,
    ) -> Result<Vec<AccountRecord>, TwoWriters> {
        self.stamp_for_export(me, stored, &|_key| false)
    }

    /// `stamp`, except that a kept session `lost` says a restart took (held in memory, never ended
    /// in this process) keeps its stamp and is left out: the other agent's copy is the only one,
    /// and it is what gives the session back. Mirrors `note_own_changes` on the import side.
    pub(crate) fn stamp_for_export(
        &mut self,
        me: LeaseHolder,
        stored: BTreeMap<AccountRecordKey, Vec<u8>>,
        lost: &dyn Fn(AccountRecordKey) -> bool,
    ) -> Result<Vec<AccountRecord>, TwoWriters> {
        let mut stamps = self.stamps();
        let writing = writing_generation(self.lease, me);
        let mut next_seq = writing.map_or(0, |lease| {
            stamps
                .values()
                .filter(|stamp| stamp.generation.lease == lease)
                .map(|stamp| stamp.generation.seq)
                .max()
                .unwrap_or(0)
                + 1
        });
        let keys: Vec<AccountRecordKey> = stamps.keys().chain(stored.keys()).copied().collect();
        let mut records = Vec::new();
        for key in keys.into_iter().collect::<std::collections::BTreeSet<_>>() {
            let bytes = stored.get(&key);
            let now = digest(bytes.map(Vec::as_slice));
            let generation = match stamps.get(&key) {
                Some(stamp) if stamp.digest == now => stamp.generation,
                Some(stamp)
                    if matches!(key, AccountRecordKey::KeptSession { .. })
                        && bytes.is_none()
                        && stamp.digest.is_some()
                        && lost(key) =>
                {
                    continue
                }
                _ => {
                    let lease = writing.ok_or(TwoWriters(key))?;
                    let generation = RecordGeneration {
                        lease,
                        seq: next_seq,
                    };
                    next_seq += 1;
                    let _previous = stamps.insert(
                        key,
                        Stamp {
                            generation,
                            digest: now,
                        },
                    );
                    generation
                }
            };
            records.push(AccountRecord {
                key,
                generation,
                bytes: bytes.cloned(),
            });
        }
        self.set_stamps(stamps);
        Ok(records)
    }

    /// The incoming records newer than what this agent has stamped: what an import writes.
    /// An older one is superseded, and is left alone. An equal one is the same write, and whatever
    /// this agent did to it since is newer: a page that closed before it had the first mirror
    /// gives back the same records again. Only a kept session that is not in `stored` is written
    /// again: the installed agent holds those in memory, and a restart lost it.
    pub(crate) fn newer<'a>(
        &self,
        incoming: &'a [AccountRecord],
        stored: &BTreeMap<AccountRecordKey, Vec<u8>>,
    ) -> Vec<&'a AccountRecord> {
        let stamps = self.stamps();
        incoming
            .iter()
            .filter(|record| match stamps.get(&record.key) {
                None => true,
                Some(stamp) if record.generation == stamp.generation => {
                    matches!(record.key, AccountRecordKey::KeptSession { .. })
                        && stamp.digest.is_some()
                        && !stored.contains_key(&record.key)
                }
                Some(stamp) => record.generation > stamp.generation,
            })
            .collect()
    }

    /// The incoming records older than what this agent has stamped: superseded, never written.
    pub(crate) fn superseded<'a>(&self, incoming: &'a [AccountRecord]) -> Vec<&'a AccountRecord> {
        let stamps = self.stamps();
        incoming
            .iter()
            .filter(|record| {
                (stamps.get(&record.key)).is_some_and(|stamp| record.generation < stamp.generation)
            })
            .collect()
    }

    /// Stamps what the writer changed itself since anyone last looked, before another agent's
    /// records are weighed against it: unstamped, a change would pass for as old as the record it
    /// replaced. A kept session that is gone stays as it was stamped, since the installed agent
    /// has those in memory alone and is given them again (`newer`).
    pub(crate) fn note_own_changes(
        &mut self,
        me: LeaseHolder,
        stored: &BTreeMap<AccountRecordKey, Vec<u8>>,
    ) {
        if !self.lease.is_some_and(|held| held.holder == me) {
            return;
        }
        let before = self.stamps();
        if self.stamp(me, stored.clone()).is_err() {
            return;
        }
        let mut stamps = self.stamps();
        stamps.extend(before.into_iter().filter(|(key, _)| {
            matches!(key, AccountRecordKey::KeptSession { .. }) && !stored.contains_key(key)
        }));
        self.set_stamps(stamps);
    }

    /// `key` now holds what was written for `generation`; `stored` is the digest of the bytes as
    /// this agent's store keeps them (which may differ from the sender's encoding).
    pub(crate) fn written(
        &mut self,
        key: AccountRecordKey,
        generation: RecordGeneration,
        stored: RecordDigest,
    ) {
        let mut stamps = self.stamps();
        let _previous = stamps.insert(
            key,
            Stamp {
                generation,
                digest: stored,
            },
        );
        self.set_stamps(stamps);
    }
}

#[cfg(test)]
#[path = "manifest_tests.rs"]
mod tests;
