//! The standing book: every account's [`Standing`] on this device, and each enrolled account's
//! device sign-in, as `standings.rs` persists them. Pure: no I/O.

use super::standing::Standing;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

/// The key an enrolled device signs in to its account with (the SDK's `DeviceSignIn` bytes):
/// no password, no phrase. Secret; never printed.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct DeviceSignInSecret(pub(crate) Vec<u8>);

impl std::fmt::Debug for DeviceSignInSecret {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("DeviceSignInSecret(<redacted>)")
    }
}

impl Drop for DeviceSignInSecret {
    fn drop(&mut self) {
        zeroize::Zeroize::zeroize(&mut self.0);
    }
}

/// The standing book's layouts (bincode is positional: a change to it is a new version). Format 1
/// had no wake keys (`standing_v1.rs` reads it); format 2 is written.
pub(crate) const BOOK_FORMAT_V1: u8 = 1;
pub(crate) const BOOK_FORMAT_V2: u8 = 2;

/// Every account's standing on this device, by CID, and the device sign-in of each account
/// this device enrolled in.
#[derive(Clone, Default, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct StandingBook {
    accounts: BTreeMap<u64, Standing>,
    sign_ins: BTreeMap<u64, DeviceSignInSecret>,
}

impl StandingBook {
    pub(super) fn from_parts(
        accounts: BTreeMap<u64, Standing>,
        sign_ins: BTreeMap<u64, DeviceSignInSecret>,
    ) -> Self {
        Self { accounts, sign_ins }
    }

    pub(crate) fn sign_in(&self, cid: u64) -> Option<&DeviceSignInSecret> {
        self.sign_ins.get(&cid)
    }

    pub(crate) fn set_sign_in(&mut self, cid: u64, secret: DeviceSignInSecret) {
        let _ = self.sign_ins.insert(cid, secret);
    }

    pub(crate) fn get(&self, cid: u64) -> Option<&Standing> {
        self.accounts.get(&cid)
    }

    pub(crate) fn set(&mut self, cid: u64, standing: Standing) {
        let _ = self.accounts.insert(cid, standing);
    }

    pub(crate) fn remove(&mut self, cid: u64) {
        drop((self.accounts.remove(&cid), self.sign_ins.remove(&cid)));
    }

    pub(crate) fn accounts(&self) -> BTreeSet<u64> {
        let named = self.accounts.keys().chain(self.sign_ins.keys());
        named.copied().collect()
    }

    /// Adds what another agent of this device keeps for the accounts `of`. A standing of this book
    /// is replaced only by a later one of the same kind and identity (`Standing::follows`), and a
    /// device sign-in never.
    pub(crate) fn add_of(&mut self, theirs: Self, of: &BTreeSet<u64>) {
        for (cid, standing) in theirs.accounts {
            let later = self.get(cid).is_none_or(|own| standing.follows(own));
            if of.contains(&cid) && later {
                self.set(cid, standing);
            }
        }
        for (cid, secret) in theirs.sign_ins {
            if of.contains(&cid) && self.sign_in(cid).is_none() {
                self.set_sign_in(cid, secret);
            }
        }
    }

    /// `BOOK_FORMAT_V2 ‖ bincode`. Not JSON: the answered offers are keyed by 32-byte nonces,
    /// which are no JSON object key.
    pub(crate) fn encode(&self) -> Result<Vec<u8>, String> {
        let body = bincode2::serialize(self)
            .map_err(|err| format!("the device standings do not encode: {err}"))?;
        Ok([&[BOOK_FORMAT_V2][..], &body].concat())
    }

    pub(crate) fn decode(bytes: &[u8]) -> Result<Self, String> {
        match bytes {
            [BOOK_FORMAT_V2, body @ ..] => bincode2::deserialize(body)
                .map_err(|err| format!("the stored device standings do not parse: {err}")),
            [BOOK_FORMAT_V1, body @ ..] => super::standing_v1::decode(body),
            _ => Err("the stored device standings are not a format this agent reads".into()),
        }
    }
}
