//! The identity key each account pinned for each peer, and a changed key waiting for the
//! person's acceptance. Pure: no I/O; `pins.rs` persists it.
//!
//! A pin is made the first time a peer signs an exchange with a verified key, and changes only
//! when the person accepts the key a refused exchange presented, naming it by its fingerprint, or
//! when the SDK proves the pinned key was a device key its identity now certifies (a migration).
//! Each pin keeps the freshest revocation list its identity presented.

use citadel_identity::{
    base64url_decode, base64url_encode, fingerprint, fingerprint_grouped, MlDsa65Pk,
};
use citadel_sdk::prelude::device_cert::{fresher, RevocationList};
use citadel_sdk::prelude::PinUpdate;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct PeerPin {
    pub(crate) key: Vec<u8>,
    /// A key the peer signed with since, refused until the person accepts it.
    pub(crate) pending: Option<Vec<u8>>,
    /// The freshest revocation list the pinned identity presented.
    pub(crate) revocations: Option<RevocationList>,
}

#[derive(Clone, Default, Debug, PartialEq, Eq)]
pub(crate) struct PinBook {
    pins: BTreeMap<(u64, u64), PeerPin>,
}

/// Why an accept pinned nothing.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum NotAccepted {
    NothingPending,
    /// The pending key is not the one the person was shown.
    OtherKey {
        pending: String,
    },
}

impl std::fmt::Display for NotAccepted {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NothingPending => write!(f, "no changed key is waiting for this peer"),
            Self::OtherKey { pending } => {
                write!(f, "the waiting key is {pending}, not the one accepted")
            }
        }
    }
}

/// The 16-character fingerprint of an encoded identity key, `None` if it is not one.
pub(crate) fn fingerprint_of(key: &[u8]) -> Option<String> {
    MlDsa65Pk::from_bytes(key).ok().map(|pk| fingerprint(&pk))
}

/// `abcd-efgh-ijkl-mnop`, as the person compares it.
pub(crate) fn grouped_fingerprint_of(key: &[u8]) -> Option<String> {
    MlDsa65Pk::from_bytes(key)
        .ok()
        .map(|pk| fingerprint_grouped(&pk))
}

impl PinBook {
    pub(crate) fn pin(&self, local: u64, peer: u64) -> Option<&PeerPin> {
        self.pins.get(&(local, peer))
    }

    /// Keeps what the SDK verified: a first pin, a pin moved from the device key it `replaces`
    /// to the identity, or a fresher list for the pinned identity. `false` if nothing changed; a
    /// pin the update neither matches nor replaces is never touched.
    pub(crate) fn save(&mut self, local: u64, peer: u64, update: &PinUpdate) -> bool {
        let Some(pin) = self.pins.get_mut(&(local, peer)) else {
            let pin = PeerPin {
                key: update.identity_key.clone(),
                pending: None,
                revocations: update.revocations.clone(),
            };
            self.pins.insert((local, peer), pin);
            return true;
        };
        if update.replaces.as_deref() == Some(pin.key.as_slice()) {
            pin.key = update.identity_key.clone();
            pin.pending = None;
            pin.revocations = update.revocations.clone();
            return true;
        }
        if pin.key != update.identity_key {
            return false;
        }
        let kept = fresher(pin.revocations.as_ref(), update.revocations.as_ref()).cloned();
        let changed = kept != pin.revocations;
        pin.revocations = kept;
        changed
    }

    pub(crate) fn forget(&mut self, local: u64) {
        self.pins.retain(|(of, _), _| *of != local);
    }

    /// The accounts of this device it has a pin of.
    pub(crate) fn accounts(&self) -> BTreeSet<u64> {
        self.pins.keys().map(|(local, _)| *local).collect()
    }

    /// Adds what another agent of this device keeps for the accounts `of`. A pin of this book stays:
    /// another key there waits for the person here too, and only a fresher list of the same
    /// identity's is taken.
    pub(crate) fn add_of(&mut self, theirs: Self, of: &BTreeSet<u64>) {
        let theirs = theirs.pins.into_iter();
        for ((local, peer), pin) in theirs.filter(|((local, _), _)| of.contains(local)) {
            match self.pins.get_mut(&(local, peer)) {
                None => {
                    self.pins.insert((local, peer), pin);
                }
                Some(own) if own.key == pin.key => {
                    own.revocations =
                        fresher(own.revocations.as_ref(), pin.revocations.as_ref()).cloned();
                    own.pending = own.pending.take().or(pin.pending);
                }
                Some(own) => own.pending = Some(pin.key),
            }
        }
    }

    /// Records the key a refused exchange presented; `true` if it is newly waiting.
    pub(crate) fn record_change(&mut self, local: u64, peer: u64, presented: &[u8]) -> bool {
        match self.pins.get_mut(&(local, peer)) {
            Some(pin) if pin.pending.as_deref() != Some(presented) => {
                pin.pending = Some(presented.to_vec());
                true
            }
            _ => false,
        }
    }

    /// Pins the waiting key, if it is the one whose fingerprint the person accepted.
    pub(crate) fn accept(
        &mut self,
        local: u64,
        peer: u64,
        accepted_fingerprint: &str,
    ) -> Result<Vec<u8>, NotAccepted> {
        let pin = self.pins.get_mut(&(local, peer));
        let pending = pin
            .as_ref()
            .and_then(|pin| pin.pending.clone())
            .ok_or(NotAccepted::NothingPending)?;
        let accepted = accepted_fingerprint.replace('-', "");
        if fingerprint_of(&pending).as_deref() != Some(accepted.as_str()) {
            return Err(NotAccepted::OtherKey {
                pending: grouped_fingerprint_of(&pending).unwrap_or_default(),
            });
        }
        let pin = pin.ok_or(NotAccepted::NothingPending)?;
        pin.key = pending.clone();
        pin.pending = None;
        pin.revocations = None;
        Ok(pending)
    }
}

#[derive(Serialize, Deserialize)]
struct StoredPin {
    local_cid: u64,
    peer_cid: u64,
    key: String,
    pending: Option<String>,
    /// Absent in a book written before revocation lists: none kept.
    revocations: Option<RevocationList>,
}

impl PinBook {
    pub(crate) fn encode(&self) -> Vec<u8> {
        let stored: Vec<StoredPin> = self
            .pins
            .iter()
            .map(|(&(local_cid, peer_cid), pin)| StoredPin {
                local_cid,
                peer_cid,
                key: base64url_encode(&pin.key),
                pending: pin.pending.as_deref().map(base64url_encode),
                revocations: pin.revocations.clone(),
            })
            .collect();
        serde_json::to_vec(&stored).unwrap_or_else(|_| unreachable!("pins always encode"))
    }

    pub(crate) fn decode(bytes: &[u8]) -> Result<Self, String> {
        let stored: Vec<StoredPin> = serde_json::from_slice(bytes)
            .map_err(|err| format!("the stored peer identity keys do not parse: {err}"))?;
        let mut book = PinBook::default();
        for entry in stored {
            let key = base64url_decode(&entry.key)?;
            let pending = entry.pending.as_deref().map(base64url_decode).transpose()?;
            let pin = PeerPin {
                key,
                pending,
                revocations: entry.revocations,
            };
            book.pins.insert((entry.local_cid, entry.peer_cid), pin);
        }
        Ok(book)
    }
}

#[cfg(test)]
#[path = "book_tests.rs"]
mod tests;
