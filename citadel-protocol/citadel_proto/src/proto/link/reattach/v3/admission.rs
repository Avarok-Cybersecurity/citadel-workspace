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
//!
//! A frame the client gave up on is only refused too: a committed resume, or the acknowledgement
//! of a link a rekey sent, named it (`given_up`). A list takes effect when its own resume
//! consumes the link, never at admission, so naming frames excuses nothing for a resume that
//! does not commit.

use super::bucket::{Bucket, ResumeRate};
use super::chain::Challenge;
use super::excuses::Known;
use super::given_up::{FrameDigest, GivenUp};
use super::wire::LinkName;
use crate::proto::link::Millis;
use crate::proto::session_resume::ResumeToken;
use std::collections::HashMap;
use std::time::Duration;

#[path = "admission_terms.rs"]
mod terms;
pub(crate) use terms::{FirstUnknown, LinkKeys, Pending, ResumeKey, ResumeTally};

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
    /// When it was admitted and answered: a P2P end remembers its next link until a lookahead
    /// window past this ([`ResumeHolds::with_lookahead`]).
    at: Millis,
    /// Its path did not confirm in time: no confirmation commits it any more, though a P2P end
    /// still admits a proof over its next link within the lookahead window.
    abandoned: bool,
    /// The index the commit installs: one past the link the resume answered.
    next_n: u64,
    pending: Pending,
    frame: FrameDigest,
    /// The ratchet version the frame was sealed under.
    version: u32,
    /// The resumes the frame names: known once it consumes its link.
    given_up: GivenUp,
}

struct Held {
    token: ResumeToken,
    current: Link,
    /// The link before `current`, until the client acknowledges `current`.
    previous: Option<Link>,
    key: Option<ResumeKey>,
    last_attempt: Option<u64>,
    tentative: Option<Tentative>,
    /// Every committed frame: their exact replays are not theft.
    committed: Known,
    /// The frames the client named as given up on, in a resume that consumed its link or in a
    /// link's acknowledgement: arriving late, they are not theft.
    given_up: Known,
    first_unknown: FirstUnknown,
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
    /// P2P only (P2P.md §6, "Lost confirmation"): how long an answered attempt's next link stays
    /// admissible after its confirmation was lost. `None` for C2S, whose behaviour is unchanged.
    lookahead: Option<Duration>,
    held: HashMap<LinkName, Held>,
    tally: ResumeTally,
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
            lookahead: None,
            held: HashMap::new(),
            tally: ResumeTally::default(),
        }
    }

    /// A P2P end's holds: an answered attempt's next link, and only that one, stays admissible
    /// for `window` after the answer, as if its lost confirmation had arrived.
    pub(crate) fn with_lookahead(self, window: Duration) -> Self {
        Self {
            lookahead: Some(window),
            ..self
        }
    }

    /// `key`'s session, issued `token` and its first link `c0` at connect, when `L` was `latest`;
    /// `first_unknown`, by what its client signed in as.
    pub(crate) fn issue(
        &mut self,
        key: LinkName,
        token: ResumeToken,
        c0: Challenge,
        latest: u32,
        now: Millis,
        first_unknown: FirstUnknown,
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
            committed: Known::default(),
            given_up: Known::default(),
            first_unknown,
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
}

#[path = "admit.rs"]
mod admit;
#[path = "admit_consumed.rs"]
mod consumed;
#[path = "admission_named.rs"]
mod named;
#[path = "admission_rekey.rs"]
mod rekey;
