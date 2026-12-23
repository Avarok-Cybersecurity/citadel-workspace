//! The target's record of announced tunnels (VOLUNTEER-RELAY.md §2.3 step 1, S2). A target
//! accepts a volunteer's offer only for an intent the requester sent it over their own channel,
//! which the volunteer cannot read: so a volunteer can neither invent a tunnel "from" a peer nor
//! replay an old one. Each intent is single-use and lives [`INTENT_LIFETIME`].

use std::collections::HashMap;
use std::time::Duration;

use super::RelayNonce;

pub const INTENT_LIFETIME: Duration = Duration::from_secs(20);
/// Live intents one requester may hold at the target, so a peer cannot grow the store.
pub const MAX_INTENTS_PER_REQUESTER: usize = 4;

#[derive(Clone, Debug, PartialEq, Eq)]
struct Intent {
    attempt_id: u64,
    forwarder: u64,
    nonce: RelayNonce,
    at: Duration,
}

/// The live intents, keyed by requester.
#[derive(Clone, Debug, Default)]
pub struct IntentStore {
    live: HashMap<u64, Vec<Intent>>,
}

impl IntentStore {
    /// Records an intent. Refused when the requester already holds
    /// [`MAX_INTENTS_PER_REQUESTER`] live ones.
    pub fn record(
        &mut self,
        requester: u64,
        attempt_id: u64,
        forwarder: u64,
        nonce: RelayNonce,
        now: Duration,
    ) -> bool {
        let held = self.live.entry(requester).or_default();
        held.retain(|i| alive(i, now));
        if held.len() >= MAX_INTENTS_PER_REQUESTER {
            return false;
        }
        held.push(Intent {
            attempt_id,
            forwarder,
            nonce,
            at: now,
        });
        true
    }

    /// Consumes the live intent of `requester` through `forwarder` with `nonce`, returning its
    /// attempt id. An expired, already-used or mismatched intent never matches.
    pub fn take(
        &mut self,
        requester: u64,
        forwarder: u64,
        nonce: &RelayNonce,
        now: Duration,
    ) -> Option<u64> {
        let held = self.live.get_mut(&requester)?;
        held.retain(|i| alive(i, now));
        let at = held
            .iter()
            .position(|i| i.forwarder == forwarder && same_nonce(&i.nonce, nonce))?;
        Some(held.swap_remove(at).attempt_id)
    }

    /// Drops every expired intent and every requester left with none.
    pub fn prune(&mut self, now: Duration) {
        self.live.retain(|_, held| {
            held.retain(|i| alive(i, now));
            !held.is_empty()
        });
    }

    pub fn len(&self) -> usize {
        self.live.values().map(Vec::len).sum()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

fn alive(intent: &Intent, now: Duration) -> bool {
    now >= intent.at && now - intent.at < INTENT_LIFETIME
}

/// Compares in time independent of where the nonces differ.
fn same_nonce(a: &RelayNonce, b: &RelayNonce) -> bool {
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}
