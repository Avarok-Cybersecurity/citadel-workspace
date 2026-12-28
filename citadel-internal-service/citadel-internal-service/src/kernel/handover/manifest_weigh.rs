//! The incoming records weighed against what this agent has stamped. Pure.

use super::manifest::Manifest;
use citadel_internal_service_types::{AccountRecord, AccountRecordKey};
use std::collections::BTreeMap;

impl Manifest {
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

    /// The incoming records of several accounts that are the same write this agent has stamped.
    pub(crate) fn taken_already<'a>(
        &self,
        incoming: &'a [AccountRecord],
    ) -> Vec<&'a AccountRecord> {
        let stamps = self.stamps();
        let of_several = |key| {
            matches!(
                key,
                AccountRecordKey::PeerPins
                    | AccountRecordKey::DeviceStandings
                    | AccountRecordKey::FileKeys
            )
        };
        incoming
            .iter()
            .filter(|record| of_several(record.key))
            .filter(|record| {
                (stamps.get(&record.key)).is_some_and(|stamp| record.generation == stamp.generation)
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
}
