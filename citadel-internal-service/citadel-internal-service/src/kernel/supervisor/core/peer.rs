//! What the core remembers about one peer, and the backoff arithmetic.

use super::super::policy::{Backoff, SupervisorPolicy};
use super::super::types::{Cid, Millis};
use crate::kernel::reconnect::instance::Instance;
use citadel_internal_service_types::P2pPathReport;
use std::time::Duration;

/// Connections whose end is remembered per peer. Late reports trail their end by seconds, in
/// which a peer opens a handful of connections at most.
const ENDED_KEPT: usize = 8;

/// One retried action: when it may next run, and how many times it has run since the last
/// stable route.
#[derive(Debug, Clone, Copy)]
pub(super) struct Retry {
    pub attempts: u32,
    pub next_at: Millis,
    pub in_flight: bool,
}

impl Retry {
    pub fn new(now: Millis) -> Self {
        Self {
            attempts: 0,
            next_at: now,
            in_flight: false,
        }
    }
}

#[derive(Debug, Clone)]
pub(super) struct Peer {
    pub connected: bool,
    /// The SDK's name for the live connection, once a report carried it.
    pub link: Option<Instance>,
    /// Counts the connections the core has held; a path command names the one it was for.
    pub epoch: u64,
    /// The last connections that ended: a report of one coming up is about the past.
    ended: Vec<Instance>,
    /// A dial was issued and has not answered. Unlike `dial.in_flight`, a connection coming
    /// up does not clear it: only the answer does.
    pub answer_owed: bool,
    /// A connection ended while the dial's answer was owed: it may describe that one.
    pub lost_while_dialling: bool,
    pub path: Option<P2pPathReport>,
    /// When the current connection came up.
    pub since: Option<Millis>,
    /// When a connected peer was last lost; cleared when it is back.
    pub lost_at: Option<Millis>,
    pub backlog: u32,
    pub interest_until: Option<Millis>,
    pub dial: Retry,
    /// Dials that failed since the peer last connected or was heard to be reachable.
    pub failed_dials: u32,
    pub upgrade: Retry,
    /// When a peer on the relay is next re-armed whatever its use (`relay_rearm`).
    pub rearm_at: Millis,
    /// Re-arms since the peer last went on the relay, reported as numbered attempts.
    pub rearms: u32,
    /// A re-arm was reported, so leaving the relay is reported too.
    pub rearm_reported: bool,
    pub dialing_reported: bool,
    pub degraded_reported: bool,
}

impl Peer {
    pub fn new(now: Millis) -> Self {
        Self {
            connected: false,
            link: None,
            epoch: 0,
            ended: Vec::new(),
            answer_owed: false,
            lost_while_dialling: false,
            path: None,
            since: None,
            lost_at: None,
            backlog: 0,
            interest_until: None,
            dial: Retry::new(now),
            failed_dials: 0,
            upgrade: Retry::new(now),
            rearm_at: now,
            rearms: 0,
            rearm_reported: false,
            dialing_reported: false,
            degraded_reported: false,
        }
    }

    pub fn remember_ended(&mut self, link: Instance) {
        if self.ended.len() == ENDED_KEPT {
            self.ended.remove(0);
        }
        self.ended.push(link);
    }

    pub fn has_ended(&self, link: Instance) -> bool {
        self.ended.contains(&link)
    }

    /// Lost soon after it came up means flapping: wait the backoff before redialling.
    pub fn back_off_dial(&mut self, now: Millis, policy: SupervisorPolicy, rng: &mut Rng) {
        self.dial.next_at = now.after(rng.delay(
            policy.dial_backoff,
            self.dial.attempts,
            policy.jitter_permille,
        ));
        self.dial.attempts = self.dial.attempts.saturating_add(1);
    }

    pub fn has_interest(&self, now: Millis) -> bool {
        self.interest_until.is_some_and(|until| until > now)
    }

    /// Queued messages or an open window: the reasons to heal a path, not just reach it.
    pub fn in_use(&self, now: Millis) -> bool {
        self.backlog > 0 || self.has_interest(now)
    }

    pub fn wanted(&self, now: Millis, redial_window: Duration) -> bool {
        self.in_use(now)
            || self
                .lost_at
                .is_some_and(|lost| now.since(lost) < redial_window)
    }

    pub fn on_relay(&self) -> bool {
        self.connected && self.path == Some(P2pPathReport::ServerRelay)
    }

    /// When this peer's path campaign is next due to be re-armed, if it is on the relay:
    /// by the in-use backoff or the slow timer, whichever comes first.
    pub fn rearm_due(&self, now: Millis) -> Option<Millis> {
        let in_use = self.in_use(now).then_some(self.upgrade.next_at);
        self.on_relay()
            .then(|| in_use.map_or(self.rearm_at, |at| at.min(self.rearm_at)))
    }
}

/// splitmix64: one 64-bit state, no dependencies, the same sequence for the same seed.
#[derive(Debug, Clone, Copy)]
pub(super) struct Rng(u64);

impl Rng {
    pub fn seeded(seed: u64, cid: Cid) -> Self {
        Self(seed ^ cid)
    }

    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    /// `backoff` after `attempts` (`Backoff::nth`), shortened by `shorten`.
    pub fn delay(&mut self, backoff: Backoff, attempts: u32, jitter_permille: u32) -> Duration {
        self.shorten(backoff.nth(attempts), jitter_permille)
    }

    /// `wait` less up to `jitter_permille`/1000 of itself: jitter only shortens, so a cap
    /// holds.
    pub fn shorten(&mut self, wait: Duration, jitter_permille: u32) -> Duration {
        let millis = u64::try_from(wait.as_millis()).unwrap_or(u64::MAX);
        let span = millis.saturating_mul(u64::from(jitter_permille)) / 1000;
        let cut = if span == 0 { 0 } else { self.next() % span };
        Duration::from_millis(millis - cut)
    }
}
