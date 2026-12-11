//! The vault's keys: the current one every account's roots are sealed under from now on, then
//! any key adopted from this device's other agent (kernel/handover) whose accounts may still be
//! sealed under it. Roots open under any of them and are sealed again under the current one
//! (`account::reseal`), so two agents that each drew a key converge without a refusal.
//!
//! Stored as the keys one after another, current first: one 32-byte key is a keyring of one,
//! which is every vault written before keyrings. Pure.

use super::seal::VAULT_KEY_LEN;
use zeroize::Zeroizing;

pub(crate) type VaultKey = Zeroizing<[u8; VAULT_KEY_LEN]>;

pub(crate) struct VaultKeys {
    pub(crate) current: VaultKey,
    /// Adopted keys, oldest first; never the current one, never twice.
    pub(crate) others: Vec<VaultKey>,
}

impl VaultKeys {
    pub(crate) fn of(current: VaultKey) -> Self {
        Self {
            current,
            others: Vec::new(),
        }
    }

    /// Every key, the current one first: the order roots are tried in.
    pub(crate) fn all(&self) -> impl Iterator<Item = &[u8; VAULT_KEY_LEN]> {
        std::iter::once(&*self.current).chain(self.others.iter().map(|key| &**key))
    }

    pub(crate) fn encode(&self) -> Zeroizing<Vec<u8>> {
        Zeroizing::new(self.all().flatten().copied().collect())
    }

    /// One or more whole keys; anything else is not a vault this agent wrote.
    pub(crate) fn decode(bytes: &[u8]) -> Result<Self, String> {
        let (keys, rest) = bytes.as_chunks::<VAULT_KEY_LEN>();
        let (Some(current), true) = (keys.first(), rest.is_empty()) else {
            return Err("the RE-VFS vault is not a whole number of 32-byte keys".to_string());
        };
        let mut ring = Self::of(Zeroizing::new(*current));
        for key in &keys[1..] {
            ring.add(Zeroizing::new(*key));
        }
        Ok(ring)
    }

    /// This ring with `incoming`'s keys added after its own; `None` when it already holds them
    /// all. The current key stays this agent's: its accounts are sealed under it.
    pub(crate) fn with(&self, incoming: &Self) -> Option<Self> {
        let mut next = Self::of(self.current.clone());
        next.others = self.others.clone();
        let before = next.others.len();
        for key in incoming.all() {
            next.add(Zeroizing::new(*key));
        }
        (next.others.len() > before).then_some(next)
    }

    fn add(&mut self, key: VaultKey) {
        if !self.all().any(|held| *held == *key) {
            self.others.push(key);
        }
    }
}

#[cfg(test)]
#[path = "keyring_tests.rs"]
mod tests;
