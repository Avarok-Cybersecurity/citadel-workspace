//! The pairings under way on this agent, in memory only: a restart ends them, and both people
//! start again. Each belongs to the window connection that began it (no other connection can
//! advance it), lives at most as long as the offer can be answered, and is taken out for each
//! step and put back only when the step succeeds, so any refusal ends it. The one exception is a
//! handover's proof: a refused one puts the handover back, so it cannot end the real one.

use super::handover::Handing;
use citadel_sdk::prelude::device_cert::DeviceId;
use citadel_sdk::prelude::device_pairing::{
    ApproverPairing, ConfirmedJoin, HeardPairing, JoiningDevice, OFFER_LIFETIME_S,
};
use parking_lot::Mutex;
use std::collections::HashMap;
use uuid::Uuid;

#[cfg(test)]
#[path = "pending_tests.rs"]
mod tests;

/// At most this many pairings at once on one agent; beyond it, new ones are refused.
pub(crate) const MAX_PAIRINGS: usize = 16;

pub(crate) enum Step {
    JoinOffered(JoiningDevice),
    JoinHeard(HeardPairing),
    JoinConfirmed(ConfirmedJoin),
    Answered {
        cid: u64,
        pairing: ApproverPairing,
        handover: bool,
    },
    /// Sealed with the root for `device_id`; waits for `DeviceHandoverComplete` and its proof.
    HandingOver {
        cid: u64,
        handing: Handing,
        device_id: DeviceId,
    },
}

pub(crate) struct Pairing {
    pub(crate) step: Step,
    /// What the new device calls itself.
    pub(crate) label: String,
    /// The offer's digest (the QR code's), which a handover proof signs.
    pub(crate) offer_digest: [u8; 32],
    /// The app a sign-in window signs in for; `None` for a device.
    pub(crate) sign_in_window: Option<String>,
}

struct Entry {
    owner: Uuid,
    started_s: u64,
    pairing: Pairing,
}

#[derive(Default)]
pub(crate) struct Pairings(Mutex<HashMap<Uuid, Entry>>);

impl Pairings {
    /// Records a new pairing for `owner`, returning its id.
    pub(crate) fn start(&self, owner: Uuid, pairing: Pairing, now_s: u64) -> Result<Uuid, String> {
        let mut map = self.0.lock();
        map.retain(|_, entry| live(entry.started_s, now_s));
        if map.len() >= MAX_PAIRINGS {
            return Err("too many device pairings are under way; finish or wait for one".into());
        }
        let id = Uuid::new_v4();
        let _ = map.insert(
            id,
            Entry {
                owner,
                started_s: now_s,
                pairing,
            },
        );
        Ok(id)
    }

    /// Takes the pairing out for its next step. It is gone unless `put` returns it.
    pub(crate) fn take(&self, id: Uuid, owner: Uuid, now_s: u64) -> Result<(Pairing, u64), String> {
        let mut map = self.0.lock();
        match map.get(&id) {
            None => return Err("no such device pairing; it may have expired".into()),
            Some(entry) if entry.owner != owner => {
                return Err("that device pairing belongs to another window".into())
            }
            Some(_) => {}
        }
        let entry = map
            .remove(&id)
            .unwrap_or_else(|| unreachable!("checked under the same lock"));
        if !live(entry.started_s, now_s) {
            return Err("the device pairing expired; start again".into());
        }
        Ok((entry.pairing, entry.started_s))
    }

    /// Returns a pairing after a successful step, keeping its start time.
    pub(crate) fn put(&self, id: Uuid, owner: Uuid, pairing: Pairing, started_s: u64) {
        let _ = self.0.lock().insert(
            id,
            Entry {
                owner,
                started_s,
                pairing,
            },
        );
    }
}

fn live(started_s: u64, now_s: u64) -> bool {
    now_s.saturating_sub(started_s) <= OFFER_LIFETIME_S
}
