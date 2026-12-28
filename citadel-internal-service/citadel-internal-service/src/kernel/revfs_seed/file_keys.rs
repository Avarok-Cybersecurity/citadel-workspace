//! The file keys this device's other agent handed over, by account: with one of them an agent
//! signs an account in and opens its files, without the root the key was derived from. A browser
//! keeps the installed agent's; the installed agent keeps a browser's, against the day its own
//! accounts are lost. Pure: vault.rs stores them beside the vault.
//!
//! No key is ever dropped here, except with its account when the person removes it.

use citadel_sdk::prelude::RevfsKey;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use zeroize::{Zeroize, Zeroizing};

/// The record's form. One this agent does not know is refused, and what it holds is left alone.
const VERSION: u8 = 1;

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct FileKey {
    key: [u8; 32],
    /// The agent that handed it over holds the root it comes from, sealed under a key of its own:
    /// only then may a browser let go of that root (kernel/handover/vault_drop.rs).
    pub(crate) root_held: bool,
}

impl Drop for FileKey {
    fn drop(&mut self) {
        self.key.zeroize();
    }
}

impl std::fmt::Debug for FileKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "FileKey(redacted, root_held: {})", self.root_held)
    }
}

impl FileKey {
    pub(crate) fn of(key: &RevfsKey, root_held: bool) -> Self {
        Self {
            key: *key.to_stored(),
            root_held,
        }
    }

    pub(crate) fn key(&self) -> RevfsKey {
        RevfsKey::from_stored(Zeroizing::new(self.key))
    }

    /// The same key, from an agent that does not hold its root.
    pub(crate) fn without_root(&self) -> Self {
        Self {
            key: self.key,
            root_held: false,
        }
    }

    /// The whole key, never its id alone.
    pub(crate) fn is(&self, other: &Self) -> bool {
        self.key == other.key
    }
}

/// Each account's keys, the current one first.
#[derive(Clone, Default, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct FileKeys(BTreeMap<u64, Vec<FileKey>>);

impl FileKeys {
    pub(crate) fn encode(&self) -> Result<Zeroizing<Vec<u8>>, String> {
        bincode2::serialize(&(VERSION, self))
            .map(Zeroizing::new)
            .map_err(|err| format!("the file keys could not be written down: {err}"))
    }

    pub(crate) fn decode(bytes: &[u8]) -> Result<Self, String> {
        let unknown = "the file keys are not in a form this agent knows";
        if bytes.first() != Some(&VERSION) {
            return Err(unknown.to_string());
        }
        bincode2::deserialize::<(u8, Self)>(bytes)
            .map(|(_version, keys)| keys)
            .map_err(|_| unknown.to_string())
    }

    pub(crate) fn of(&self, cid: u64) -> &[FileKey] {
        self.0.get(&cid).map_or(&[], Vec::as_slice)
    }

    pub(crate) fn accounts(&self) -> impl Iterator<Item = u64> + '_ {
        self.0.keys().copied()
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// `keys` after the ones `cid` has, each once.
    pub(crate) fn add(&mut self, cid: u64, keys: &[FileKey]) {
        let held = self.0.entry(cid).or_default();
        for key in keys {
            if !held.iter().any(|one| one.is(key)) {
                held.push(key.clone());
            }
        }
    }

    /// The writer's keys in its order, then what this agent holds that the writer did not name:
    /// kept, and no longer said to have a root there.
    pub(crate) fn follow(&mut self, incoming: &Self) {
        for (cid, keys) in &incoming.0 {
            let before = self.0.insert(*cid, keys.clone()).unwrap_or_default();
            let unnamed: Vec<FileKey> = before.iter().map(FileKey::without_root).collect();
            self.add(*cid, &unnamed);
        }
    }

    /// Another agent's keys, after this one's own; whether that agent holds their roots says
    /// nothing of this one.
    pub(crate) fn add_all_without_roots(&mut self, incoming: &Self) {
        for (cid, keys) in &incoming.0 {
            let keys: Vec<FileKey> = keys.iter().map(FileKey::without_root).collect();
            self.add(*cid, &keys);
        }
    }

    /// The keys of the accounts `of` names.
    pub(crate) fn only(mut self, of: impl Fn(u64) -> bool) -> Self {
        self.0.retain(|cid, _| of(*cid));
        self
    }

    /// The person removed the account from this device.
    pub(crate) fn forget(&mut self, cid: u64) {
        let _keys = self.0.remove(&cid);
    }
}

#[cfg(test)]
#[path = "file_keys_tests.rs"]
mod tests;
