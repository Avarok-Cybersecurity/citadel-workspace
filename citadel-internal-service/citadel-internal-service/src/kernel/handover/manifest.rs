//! What one agent knows of its records' generations, and the two rules over it
//! (docs/AGENT-HANDOVER.md §3): the writer stamps what changed, and an import takes what is
//! newer. Pure; the manifest is kept as JSON beside the records (`store.rs`).

use super::lease::writing_generation;
use super::ports::Stored;
use citadel_internal_service_types::{
    AccountRecord, AccountRecordKey, LeaseHolder, RecordGeneration, WriterLease,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};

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
    pub(super) fn stamps(&self) -> BTreeMap<AccountRecordKey, Stamp> {
        self.stamps.iter().copied().collect()
    }

    fn set_stamps(&mut self, stamps: BTreeMap<AccountRecordKey, Stamp>) {
        self.stamps = stamps.into_iter().collect();
    }

    /// Every record as stored now, each with its generation. A record that changed (or
    /// appeared, or went) since it was stamped is stamped anew when `me` is the writer, and
    /// refused when it is not. A removal is kept as a stamp with no digest, so it is exported.
    /// One `lost` names (a kept session a restart took, held in memory and never ended in this
    /// process; an account left out) keeps its stamp and is left out: the other agent's copy is
    /// what gives it back. Mirrors `note_own_changes` on the import side.
    /// A browser that is not the writer leaves out page values that are not as they were stamped,
    /// and gives the rest: they hold no key and no counter, each agent keeps its own, and the
    /// writer's next ones are taken. A store of version 0.15.39 has them stamped with the delivery
    /// notes among them (page_values.rs), which are not read as page values here.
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
        for key in keys.into_iter().collect::<BTreeSet<_>>() {
            let bytes = stored.get(&key);
            let now = digest(bytes.map(Vec::as_slice));
            let generation = match stamps.get(&key) {
                Some(stamp) if stamp.digest == now => stamp.generation,
                Some(stamp) if bytes.is_none() && stamp.digest.is_some() && lost(key) => continue,
                _ if writing.is_none()
                    && me == LeaseHolder::InPageAgent
                    && key == AccountRecordKey::PageValues =>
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

    /// Stamps what the writer changed itself since anyone last looked, before another agent's
    /// records are weighed against it: unstamped, a change would pass for as old as the record it
    /// replaced. A kept session that is gone stays as it was stamped, since the installed agent
    /// has those in memory alone and is given them again (`newer`); so does a vault it no longer
    /// sends, whose stamp says that it left (`has`), and what `lost` says did not end, such as an
    /// account that does not read now: stamped as gone, the next copy would remove it elsewhere.
    pub(crate) fn note_own_changes(
        &mut self,
        me: LeaseHolder,
        stored: &BTreeMap<AccountRecordKey, Vec<u8>>,
        lost: &dyn Fn(AccountRecordKey) -> bool,
    ) {
        if !self.lease.is_some_and(|held| held.holder == me) {
            return;
        }
        let before = self.stamps();
        if self.stamp_for_export(me, stored.clone(), lost).is_err() {
            return;
        }
        let mut stamps = self.stamps();
        stamps.extend(before.into_iter().filter(|(key, _)| {
            let elsewhere = matches!(
                key,
                AccountRecordKey::KeptSession { .. } | AccountRecordKey::RevfsVault
            );
            elsewhere && !stored.contains_key(key)
        }));
        self.set_stamps(stamps);
    }

    /// What a follower keeps of its own and never stamped, as a browser that was never the writer
    /// has it: older than anything written since, and no change made here.
    pub(crate) fn note_kept(&mut self, stored: &BTreeMap<AccountRecordKey, Vec<u8>>) {
        let mut stamps = self.stamps();
        for (key, bytes) in stored {
            let _own = stamps.entry(*key).or_insert(Stamp {
                generation: RecordGeneration { lease: 0, seq: 0 },
                digest: digest(Some(bytes)),
            });
        }
        self.set_stamps(stamps);
    }

    /// The file keys a browser reads from its own vault (roots_port.rs `stored`), where it is not
    /// the writer and never stamped them: kept, as above. A browser of version 0.15.39 has a vault
    /// and no such stamp, and what it has goes back with them.
    pub(crate) fn note_keys_of_own_vault(
        &mut self,
        me: LeaseHolder,
        stored: &BTreeMap<AccountRecordKey, Vec<u8>>,
    ) {
        let writes = self.lease.is_some_and(|held| held.holder == me);
        if writes || !stored.contains_key(&AccountRecordKey::RevfsVault) {
            return;
        }
        let key = AccountRecordKey::FileKeys;
        if let Some(bytes) = stored.get(&key) {
            self.note_kept(&BTreeMap::from([(key, bytes.clone())]));
        }
    }

    /// The records that are not as they were stamped, those that are gone among them.
    pub(super) fn changed(&self, stored: &Stored) -> BTreeSet<AccountRecordKey> {
        let stamps = self.stamps();
        let keys = stamps.keys().chain(stored.keys()).copied();
        keys.filter(|key| {
            let stamped = stamps.get(key).and_then(|stamp| stamp.digest);
            stamped != digest(stored.get(key).map(Vec::as_slice))
        })
        .collect()
    }

    /// What of `wrote` ended here ended under `lease`: after anything a browser did with its copy
    /// before the lease was taken, and before anything it does later.
    pub(super) fn ended_under(
        &mut self,
        lease: WriterLease,
        wrote: &BTreeSet<AccountRecordKey>,
        stored: &Stored,
    ) {
        let generation = RecordGeneration {
            lease: lease.generation,
            seq: 0,
        };
        for key in wrote.iter().filter(|key| !stored.contains_key(key)) {
            self.written(*key, generation, None);
        }
    }

    /// `key` was sent or received since it was last forgotten.
    pub(crate) fn has(&self, key: AccountRecordKey) -> bool {
        self.stamps.iter().any(|(stamped, _)| *stamped == key)
    }

    pub(crate) fn forget(&mut self, key: AccountRecordKey) {
        self.stamps.retain(|(stamped, _)| *stamped != key);
    }

    /// What this agent holds for `key` now is what the record of its generation left here, though
    /// other bytes were sent: a follower merged them, and changed nothing itself.
    pub(crate) fn settle(&mut self, key: AccountRecordKey, stored: RecordDigest) {
        for (_, stamp) in self.stamps.iter_mut().filter(|(one, _)| *one == key) {
            stamp.digest = stored;
        }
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
