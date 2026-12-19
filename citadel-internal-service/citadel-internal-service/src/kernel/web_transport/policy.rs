//! When a session moves onto its measured WebTransport path, and when it goes home to its
//! WebSocket (`WebTransportUpgrade::Upgrade`). Pure: the shell (`upgrade`) measures, asks, and
//! moves; this only reads samples and says what to do.
//!
//! Stable first: the WebSocket is the floor. WebTransport is taken only once it has measured
//! good (its round trip within `upgrade_rtt_margin_ms` of the WebSocket's, its loss known and at
//! most `upgrade_max_loss_pct`) `upgrade_after` times running. Once on it, the session goes home
//! after `fallback_after` degraded samples running, and then stays home for `hold_down`. The
//! fallback bar is looser than the upgrade bar, so a path sitting at the line does not flap.

use super::measure::Measured;
use citadel_io::time::Instant;
use citadel_sdk::prelude::WebTransportTimings;
use std::time::Duration;

#[derive(Debug, Clone, PartialEq)]
pub struct UpgradePolicy {
    /// WebTransport's round trip may exceed the WebSocket's by at most this to be taken.
    pub upgrade_rtt_margin_ms: f64,
    /// Its datagram loss may be at most this to be taken; an unknown loss is not good.
    pub upgrade_max_loss_pct: f32,
    /// Good samples running before the session moves onto it.
    pub upgrade_after: u32,
    /// On WebTransport, a round trip above the WebSocket's by more than this is degraded.
    pub fallback_rtt_margin_ms: f64,
    /// On WebTransport, a loss above this is degraded.
    pub fallback_max_loss_pct: f32,
    /// Degraded samples running before the session goes home.
    pub fallback_after: u32,
    /// After going home, or a move that failed, no move onto WebTransport for this long.
    pub hold_down: Duration,
    /// How often a session's paths are sampled.
    pub sample_every: Duration,
    /// How long the session's own round trip is waited for in a sample.
    pub probe_timeout: Duration,
    /// The WebTransport session's keep-alive and idle timeout.
    pub timings: WebTransportTimings,
}

/// What the shipped agent runs: a WebTransport path at most 20 ms slower than the WebSocket and
/// at most 1% loss, twice running, is taken; 60 ms slower or 5% loss three times running sends
/// the session home for ten minutes. Sampled every 30 s. A move is not timed here: the
/// protocol answers every one within two of its seal deadlines, and an answer given up on
/// could leave the agent believing the session is where it is not.
pub const AGENT_UPGRADE_POLICY: UpgradePolicy = UpgradePolicy {
    upgrade_rtt_margin_ms: 20.0,
    upgrade_max_loss_pct: 1.0,
    upgrade_after: 2,
    fallback_rtt_margin_ms: 60.0,
    fallback_max_loss_pct: 5.0,
    fallback_after: 3,
    hold_down: Duration::from_secs(600),
    sample_every: Duration::from_secs(30),
    probe_timeout: Duration::from_secs(5),
    timings: WebTransportTimings {
        keep_alive: Duration::from_secs(10),
        max_idle: Duration::from_secs(30),
    },
};

/// Which transport carries the session.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Carrier {
    WebSocket,
    WebTransport,
}

/// One round of measurement.
#[derive(Debug, Clone, PartialEq)]
pub struct Sample {
    /// The session's own round trip, over whichever transport carries it; `None` when the
    /// probe went unanswered.
    pub session_rtt_ms: Option<f64>,
    /// The WebTransport edge's figures; `None` when it could not be measured.
    pub edge: Option<Measured>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Decision {
    Stay,
    /// Move onto WebTransport.
    Upgrade,
    /// Go home to the WebSocket.
    FallBack,
}

/// One session's standing under the policy.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Standing {
    good: u32,
    degraded: u32,
    /// The WebSocket's latest round trip: what WebTransport is held against.
    websocket_rtt_ms: Option<f64>,
    held_until: Option<Instant>,
    /// The server takes no migrate (it predates 0.12.16): nothing moves, ever.
    never: bool,
}

impl Standing {
    /// The session went home, or a move failed: no move onto WebTransport before `now` plus
    /// the hold-down.
    pub fn hold(&mut self, policy: &UpgradePolicy, now: Instant) {
        self.held_until = Some(now + policy.hold_down);
        self.good = 0;
        self.degraded = 0;
    }

    /// The session's server takes no migrate.
    pub fn never(&mut self) {
        self.never = true;
    }

    /// Whether the session's server was found to take no migrate.
    pub fn is_never(&self) -> bool {
        self.never
    }
}

impl UpgradePolicy {
    /// The policy, if its fallback bar is no stricter than its upgrade bar and it counts at
    /// least one sample each way; why not otherwise.
    pub fn validated(self) -> Result<Self, String> {
        if self.fallback_rtt_margin_ms < self.upgrade_rtt_margin_ms
            || self.fallback_max_loss_pct < self.upgrade_max_loss_pct
        {
            return Err("the fallback bar is stricter than the upgrade bar: it would flap".into());
        }
        if self.upgrade_after == 0 || self.fallback_after == 0 {
            return Err("a policy acts on at least one sample".into());
        }
        if self.sample_every.is_zero() || self.probe_timeout.is_zero() {
            return Err("a policy samples and probes within some time".into());
        }
        Ok(self)
    }

    /// What to do after `sample`, taken at `now` while `carrier` carries the session.
    pub fn decide(
        &self,
        standing: &mut Standing,
        carrier: Carrier,
        sample: &Sample,
        now: Instant,
    ) -> Decision {
        if standing.never {
            return Decision::Stay;
        }
        match carrier {
            Carrier::WebSocket => self.on_websocket(standing, sample, now),
            Carrier::WebTransport => self.on_webtransport(standing, sample),
        }
    }

    fn on_websocket(&self, standing: &mut Standing, sample: &Sample, now: Instant) -> Decision {
        standing.degraded = 0;
        if sample.session_rtt_ms.is_some() {
            standing.websocket_rtt_ms = sample.session_rtt_ms;
        }
        let good = match (&sample.edge, standing.websocket_rtt_ms) {
            (Some(edge), Some(websocket)) => {
                edge.loss_pct
                    .is_some_and(|l| l <= self.upgrade_max_loss_pct)
                    && edge.rtt_ms <= websocket + self.upgrade_rtt_margin_ms
            }
            _ => false,
        };
        standing.good = if good { standing.good + 1 } else { 0 };
        let held = standing.held_until.is_some_and(|until| now < until);
        if held || standing.good < self.upgrade_after {
            return Decision::Stay;
        }
        standing.good = 0;
        Decision::Upgrade
    }

    fn on_webtransport(&self, standing: &mut Standing, sample: &Sample) -> Decision {
        standing.good = 0;
        let slow = match (sample.session_rtt_ms, standing.websocket_rtt_ms) {
            (Some(rtt), Some(websocket)) => rtt > websocket + self.fallback_rtt_margin_ms,
            (None, _) => true,
            (Some(_), None) => false,
        };
        let lossy = match &sample.edge {
            Some(edge) => edge
                .loss_pct
                .is_some_and(|l| l > self.fallback_max_loss_pct),
            None => true,
        };
        standing.degraded = if slow || lossy {
            standing.degraded + 1
        } else {
            0
        };
        if standing.degraded < self.fallback_after {
            return Decision::Stay;
        }
        standing.degraded = 0;
        Decision::FallBack
    }
}

#[cfg(test)]
#[path = "policy_tests.rs"]
mod tests;
