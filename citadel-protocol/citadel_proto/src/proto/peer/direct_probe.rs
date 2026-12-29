//! Whether a direct P2P route has earned the connection's traffic, and whether it keeps it.
//!
//! An open channel proves nothing: a WebRTC data channel can open and then carry nothing (a page
//! host that drops sends, a middlebox that passes the handshake and blackholes the rest). So a
//! direct route starts as a candidate that carries no traffic, and is promoted only once a probe
//! sealed under the peer session has gone out over it and its answer has come back. After
//! promotion the probes go on; a route whose probes or message acks stop coming back is demoted
//! to the server relay, which re-sends everything not yet acknowledged
//! ([`LinkJournal`](super::link_journal::LinkJournal)).
//!
//! This module is the decision only (no clock, no I/O): the caller passes elapsed time in and
//! acts on the [`ProbeStep`] it gets back.

use std::collections::VecDeque;
use std::time::Duration;

pub use super::direct_path_policy::{DirectPathPolicy, PRODUCTION_DIRECT_PATH_POLICY};

/// Why a promoted direct route was demoted.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DemoteReason {
    ProbeTimeout,
    AckTimeout,
}

/// What the caller does next. (A 16-byte `Copy` value returned by value: the nonce makes one
/// variant larger than the rest, which costs nothing here.)
#[allow(variant_size_differences)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ProbeStep {
    Wait,
    /// Send a probe carrying this nonce over the direct route.
    Probe(u64),
    /// The candidate's probe came back: make it the connection's route.
    Promote,
    /// The candidate never answered: close it; traffic stays on the relay.
    Abandon,
    /// The promoted route stopped delivering: fall back to the relay.
    Demote(DemoteReason),
}

/// The probes still awaiting an answer: more than a timeout's worth could never all be live.
const OUTSTANDING: usize = 16;

pub struct DirectProbe {
    policy: DirectPathPolicy,
    next_nonce: u64,
    /// The probes still awaiting an answer, and when each went out.
    outstanding: VecDeque<(u64, Duration)>,
    last_probe: Option<Duration>,
    /// How often a probe goes out now.
    every: Duration,
    /// There is a reason to doubt the route, and nothing has answered since.
    doubted: bool,
    /// Until when there was nothing to let the route go for ([`Self::hold`]).
    held: Option<Duration>,
    /// When the candidate started, then when a probe was last answered.
    last_answer: Duration,
    promoted: bool,
}

impl DirectProbe {
    /// A candidate route, starting at `now`. `nonce_seed` should be random: an answer only counts
    /// for a nonce this route sent.
    pub fn new(policy: DirectPathPolicy, nonce_seed: u64, now: Duration) -> Self {
        Self {
            policy,
            next_nonce: nonce_seed,
            outstanding: VecDeque::with_capacity(OUTSTANDING),
            last_probe: None,
            every: policy.probe_interval,
            doubted: false,
            held: None,
            last_answer: now,
            promoted: false,
        }
    }

    #[cfg(test)]
    pub fn is_promoted(&self) -> bool {
        self.promoted
    }

    /// The next step at `now`. `oldest_unacked`: how long the oldest message sent over this
    /// route has waited for its ack, if any is waiting.
    pub fn on_tick(&mut self, now: Duration, oldest_unacked: Option<Duration>) -> ProbeStep {
        let silent = now.saturating_sub(
            self.held
                .map_or(self.last_answer, |held| held.max(self.last_answer)),
        );
        if self.promoted {
            let oldest_unacked = oldest_unacked.map(|age| {
                self.held
                    .map_or(age, |held| age.min(now.saturating_sub(held)))
            });
            if oldest_unacked.is_some_and(|age| age >= self.policy.ack_timeout) {
                return ProbeStep::Demote(DemoteReason::AckTimeout);
            }
            if silent >= self.policy.probe_timeout {
                return ProbeStep::Demote(DemoteReason::ProbeTimeout);
            }
        } else if silent >= self.policy.probe_timeout {
            return ProbeStep::Abandon;
        }
        let due = self
            .last_probe
            .is_none_or(|sent| now.saturating_sub(sent) >= self.every);
        if !due {
            return ProbeStep::Wait;
        }
        let nonce = self.next_nonce;
        self.next_nonce = self.next_nonce.wrapping_add(1);
        if self.outstanding.len() == OUTSTANDING {
            let _ = self.outstanding.pop_front();
        }
        self.outstanding.push_back((nonce, now));
        self.last_probe = Some(now);
        ProbeStep::Probe(nonce)
    }

    /// Probes go out each `interval` from now on.
    pub fn probe_every(&mut self, interval: Duration) {
        self.every = interval;
    }

    /// There is a reason to doubt the route: a probe goes out at the next tick, unless the last
    /// one went out within `patience`.
    pub fn doubt(&mut self, now: Duration, patience: Duration) {
        self.doubted = true;
        self.last_probe = self
            .last_probe
            .filter(|sent| now.saturating_sub(*sent) < patience);
    }

    /// Whether a probe has waited `patience` for its answer.
    pub fn unanswered(&self, now: Duration, patience: Duration) -> bool {
        let oldest = self.outstanding.front();
        oldest.is_some_and(|(_, sent)| now.saturating_sub(*sent) >= patience)
    }

    /// Whether the route has gone silent: a probe is unanswered by when the next is due, or for
    /// `patience` on a route there is a reason to doubt.
    pub fn is_silent(&self, now: Duration, patience: Duration) -> bool {
        let within = match self.doubted {
            true => patience.min(self.every),
            false => self.every,
        };
        self.unanswered(now, within)
    }

    /// There is nothing to let the route go for at `now`: it is kept, however silent, and has its
    /// whole time to answer from when there is.
    pub fn hold(&mut self, now: Duration) {
        self.held = Some(now);
    }

    /// The path under the route is new: a probe goes out at the next tick, and the silence of
    /// those before it says nothing. When a probe was last answered stays as it was, so a route
    /// that never delivers again is let go no later for being tried again.
    pub fn restarted(&mut self) {
        self.outstanding.clear();
        self.last_probe = None;
        self.doubted = false;
    }

    /// Whether the probe `nonce` still awaits its answer.
    pub fn awaits(&self, nonce: u64) -> bool {
        self.outstanding.iter().any(|(sent, _)| *sent == nonce)
    }

    /// An answer to the probe `nonce` arrived at `now`. An answer to a probe this route did not
    /// send changes nothing.
    pub fn on_answer(&mut self, nonce: u64, now: Duration) -> ProbeStep {
        let Some(at) = self.outstanding.iter().position(|(sent, _)| *sent == nonce) else {
            return ProbeStep::Wait;
        };
        // Every probe up to this one is settled: an answer proves the route at least this fresh.
        let _ = self.outstanding.drain(..=at);
        self.last_answer = now;
        self.doubted = false;
        if self.promoted {
            return ProbeStep::Wait;
        }
        self.promoted = true;
        ProbeStep::Promote
    }
}

#[cfg(test)]
#[path = "direct_probe_tests.rs"]
mod tests;
