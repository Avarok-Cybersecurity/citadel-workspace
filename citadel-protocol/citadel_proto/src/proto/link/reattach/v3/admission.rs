//! The server's v3 resume bookkeeping and its admission rule. Pure: the caller supplies the time,
//! the session's keys ([`LinkKeys`]) and what a commit installs, so every refusal is reachable
//! from a test (TESTS.md, "Pure logic first").
//!
//! Checks run cheapest first and stop at the first that fails (THREATS.md §2): lookup, the
//! session's rate, the grace, then comparisons, then the AEAD, and the signature last. A link is
//! consumed on commit, never on admission (Q9). A new valid proof over a consumed link ends the
//! session as theft; an exact replay of a committed frame is only refused, as an observer could
//! have captured it, and a proof that does not open is never theft, as anyone can name an index
//! (Q10, CRYPTO.md §3).

use super::bucket::{Bucket, ResumeRate};
use super::chain::Challenge;
use super::wire::{LinkName, ResumeSigScheme};
use crate::proto::link::Millis;
use crate::proto::session_resume::ResumeToken;
use std::collections::{HashMap, HashSet};
use std::time::Duration;

/// A session's registered resume key, as its client's `RESUME_KEY` carries it.
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub(crate) struct ResumeKey {
    pub(crate) scheme: ResumeSigScheme,
    pub(crate) verifying: Vec<u8>,
}

/// What admission asks of the held session's keys, in cost order.
pub(crate) trait LinkKeys {
    /// The server's latest usable ratchet version, `L`.
    fn latest(&self) -> u32;
    /// Whether ratchet version `v` is still held.
    fn holds(&self, v: u32) -> bool;
    /// Whether the proof opens under the frame's version: to exactly the transcript over `link`
    /// when it is known, or at all for a link no longer kept.
    fn opens(&mut self, link: Option<&Challenge>) -> bool;
    /// Whether the signature verifies under `key`.
    fn verifies(&mut self, key: &ResumeKey) -> bool;
}

/// What a commit installs, made only once a resume has passed every check.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) struct Pending {
    /// `H(confirm_nonce)`: the commit must present it.
    pub(crate) confirm: [u8; 32],
    /// The next link, derived from the one this resume answers (CRYPTO.md §3).
    pub(crate) next: Challenge,
    /// The server's `L` when the next link is issued.
    pub(crate) latest: u32,
}

#[derive(Copy, Clone)]
struct Link {
    n: u64,
    c: Challenge,
    /// `L_e`: the server's latest version when this link was issued.
    issued_at: u32,
}

struct Tentative {
    attempt: u64,
    /// A Migrate's: until then no rekey moves the chain, as its client may still hold the link
    /// it answered (SWAP.md §2, "The freeze").
    frozen_until: Option<Millis>,
    /// The index the commit installs: one past the link the resume answered.
    next_n: u64,
    pending: Pending,
    frame: [u8; 32],
}

struct Held {
    token: ResumeToken,
    current: Link,
    /// The link before `current`, until the client acknowledges `current`.
    previous: Option<Link>,
    key: Option<ResumeKey>,
    last_attempt: Option<u64>,
    tentative: Option<Tentative>,
    /// Digests of every committed frame: their exact replays are not theft.
    committed: HashSet<[u8; 32]>,
    dropped_at: Option<Millis>,
    bucket: Bucket,
    refusals: u64,
    /// A rekey landed while a Migrate froze the chain: it moves the chain once the freeze ends.
    rotation_held: bool,
}

/// Each v3 session's resume state, by account and device.
pub(crate) struct ResumeHolds {
    grace: Duration,
    rate: ResumeRate,
    /// The longest a Migrate freezes the chain: its seal deadline.
    freeze: Duration,
    held: HashMap<LinkName, Held>,
}

impl ResumeHolds {
    /// A managed server's holds: the node's reattach grace, its policy's resume rate and seal
    /// deadline, all required, none defaulted.
    pub(crate) fn of_node(links: &crate::proto::link::ManagedLinks) -> Self {
        let policy = links.policy();
        Self::new(links.reattach_grace(), policy.resume, policy.seal_deadline)
    }

    pub(crate) fn new(grace: Duration, rate: ResumeRate, freeze: Duration) -> Self {
        Self {
            grace,
            rate,
            freeze,
            held: HashMap::new(),
        }
    }

    /// `key`'s session, issued `token` and its first link `c0` at connect, when `L` was `latest`.
    pub(crate) fn issue(
        &mut self,
        key: LinkName,
        token: ResumeToken,
        c0: Challenge,
        latest: u32,
        now: Millis,
    ) {
        let current = Link {
            n: 0,
            c: c0,
            issued_at: latest,
        };
        let held = Held {
            token,
            current,
            previous: None,
            key: None,
            last_attempt: None,
            tentative: None,
            committed: HashSet::new(),
            dropped_at: None,
            bucket: Bucket::full(self.rate, now),
            refusals: 0,
            rotation_held: false,
        };
        let _ = self.held.insert(key, held);
    }

    fn of(&mut self, key: &LinkName, token: &ResumeToken) -> Option<&mut Held> {
        self.held
            .get_mut(key)
            .filter(|held| held.token.same_as(token))
    }

    /// The session's resume key: accepted once. It arrives over a live path, so a drop recorded
    /// before it (one a v2 reattach healed while no key was registered) no longer runs a grace.
    pub(crate) fn register_key(
        &mut self,
        key: &LinkName,
        token: &ResumeToken,
        resume_key: ResumeKey,
    ) -> bool {
        match self.of(key, token) {
            Some(held) if held.key.is_none() => {
                held.key = Some(resume_key);
                held.dropped_at = None;
                true
            }
            _ => false,
        }
    }

    /// Whether `key`'s session registered its resume key.
    pub(crate) fn has_key(&self, key: &LinkName) -> bool {
        self.held.get(key).is_some_and(|held| held.key.is_some())
    }

    /// A rekey landed at `latest`, at `now`: the next link is `derive(n + 1, c_n)`. The current
    /// one stays acceptable until the client acknowledges its successor, and until then no further
    /// link is issued: an honest client is never more than one link behind, so one two back is
    /// theft. While an admitted Migrate freezes the chain, the rekey is held instead: it neither
    /// moves the chain nor drops the Migrate ([`Self::take_held_rotation`]).
    pub(crate) fn rotate(
        &mut self,
        key: &LinkName,
        token: &ResumeToken,
        (latest, now): (u32, Millis),
        derive: impl FnOnce(u64, &Challenge) -> Challenge,
    ) -> Option<u64> {
        let held = self.of(key, token).filter(|held| held.previous.is_none())?;
        let frozen = held.tentative.as_ref().and_then(|t| t.frozen_until);
        if frozen.is_some_and(|until| now < until) {
            held.rotation_held = true;
            return None;
        }
        held.rotation_held = false;
        let n = held.current.n + 1;
        held.previous = Some(held.current);
        held.current = Link {
            n,
            c: derive(n, &held.current.c),
            issued_at: latest,
        };
        held.tentative = None;
        Some(n)
    }

    /// Whether a rekey was held by a Migrate's freeze, which ended (commit or abandonment).
    pub(crate) fn take_held_rotation(&mut self, key: &LinkName) -> bool {
        let held = self.held.get_mut(key);
        held.is_some_and(|held| std::mem::take(&mut held.rotation_held))
    }

    /// The client counted the frame that carried link `n`: its predecessor retires.
    pub(crate) fn acknowledged(&mut self, key: &LinkName, token: &ResumeToken, n: u64) {
        if let Some(held) = self.of(key, token).filter(|held| held.current.n == n) {
            held.previous = None;
        }
    }

    /// The session's path dropped at `now`: it is held for the grace.
    pub(crate) fn dropped(&mut self, key: &LinkName, token: &ResumeToken, now: Millis) {
        if let Some(held) = self.of(key, token) {
            held.dropped_at = Some(now);
        }
    }

    /// The session ended for good.
    pub(crate) fn release(&mut self, key: &LinkName, token: &ResumeToken) {
        if self.of(key, token).is_some() {
            let _ = self.held.remove(key);
        }
    }

    /// Refusals counted against `key`'s session: spam is counted, and never ends it (F7).
    pub(crate) fn refusals(&self, key: &LinkName) -> Option<u64> {
        self.held.get(key).map(|held| held.refusals)
    }

    /// The current link's index.
    pub(crate) fn current(&self, key: &LinkName) -> Option<u64> {
        self.held.get(key).map(|held| held.current.n)
    }

    /// The current link, the unacknowledged previous one, and whether a rekey is held.
    #[cfg(all(test, feature = "localhost-testing", not(target_family = "wasm")))]
    pub(crate) fn chain(&self, key: &LinkName) -> Option<(u64, Option<u64>, bool)> {
        let held = self.held.get(key)?;
        Some((
            held.current.n,
            held.previous.map(|l| l.n),
            held.rotation_held,
        ))
    }
}

#[path = "admit.rs"]
mod admit;
