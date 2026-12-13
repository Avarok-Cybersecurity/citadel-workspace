//! When the loopback certificate's successor is minted, and when the agent switches to it.
//!
//! A page pins the certificate by hash (`serverCertificateHashes`), and browsers accept such a
//! certificate only while it is at most two weeks long. So the agent always holds two: the one it
//! serves and its successor, and announces both hashes to every live page. The successor is minted
//! at once (at each switch, and with a fresh certificate) and is dated to START at its own switch,
//! so it is as young as the current one was when it is served. A page that saw the pair at any
//! moment still holds the served hash for at least `switch_after` (about ten days), and up to
//! twice that, without connecting in between.
//!
//! Pure over its inputs (SBIO): the driver hands in the clock and the two slots' start times.

use std::time::Duration;

const HOUR: Duration = Duration::from_secs(3600);

/// The schedule (owner's decision, 2026-12-12): switch every ten days, successor always minted.
pub const PRODUCTION: Schedule = Schedule {
    switch_after: Duration::from_secs(10 * 24 * 3600),
};

/// A certificate's validity starts this long before its start time, so a clock a little behind the
/// browser's does not see it as not yet valid.
pub const BACKDATE: Duration = HOUR;

/// The whole validity period, backdating included: inside the browsers' two-week limit, with an
/// hour to spare for the limit being measured to the second.
pub const VALIDITY: Duration = Duration::from_secs(14 * 24 * 3600 - 3600);

/// How long after its start a certificate stops being usable.
pub fn usable_for() -> Duration {
    VALIDITY - BACKDATE
}

/// How long each certificate is served before the agent switches to its successor. Built only by
/// `new` (or `PRODUCTION`): a switch at zero would date each successor at its predecessor's start,
/// and the steps would mint and switch for ever.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Schedule {
    switch_after: Duration,
}

impl Schedule {
    /// A schedule that switches before the served certificate expires.
    pub fn new(switch_after: Duration) -> Result<Self, String> {
        if switch_after.is_zero() || switch_after >= usable_for() {
            return Err(format!(
                "the switch ({switch_after:?}) must come after the start and before the served certificate expires ({:?})",
                usable_for()
            ));
        }
        Ok(Self { switch_after })
    }

    /// When the successor of a certificate starting at `current_starts` starts.
    pub fn successor_starts(&self, current_starts: u64) -> u64 {
        current_starts + self.switch_after.as_secs()
    }

    /// The most steps `next_step` takes before it waits, from any slots at any clock: a stale
    /// current is caught up one switch at a time (a successor minted, then switched to), at most
    /// once per `switch_after` of its usable life, plus a fresh mint, a first successor and a
    /// switch to a servable next. The driver stops there rather than spin.
    pub fn steps_to_settle(&self) -> usize {
        let switches: u64 = usable_for().as_secs().div_ceil(self.switch_after.as_secs());
        2 * switches as usize + 3
    }
}

/// What the driver does next.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    /// No usable certificate to serve: mint one starting now and serve it. Pages need a new link.
    MintFresh,
    /// Mint the successor, starting at the current one's switch, and announce its hash.
    MintNext,
    /// Serve the successor; a new successor is minted next.
    Switch,
    /// Nothing to do for this long.
    Wait(Duration),
}

/// Within its validity at `now`: from `BACKDATE` before its start until it expires. A start far
/// in the future (the clock moved backwards) is not servable.
fn servable(now: u64, starts: u64) -> bool {
    now + BACKDATE.as_secs() >= starts && now < starts + usable_for().as_secs()
}

fn expired(now: u64, starts: u64) -> bool {
    now >= starts + usable_for().as_secs()
}

/// The step for the certificates starting at `current` and `next` (Unix seconds), at `now`.
pub fn next_step(schedule: &Schedule, now: u64, current: Option<u64>, next: Option<u64>) -> Step {
    let next_servable = next.is_some_and(|n| servable(now, n));
    let Some(current) = current.filter(|c| servable(now, *c)) else {
        return if next_servable {
            Step::Switch
        } else {
            Step::MintFresh
        };
    };
    let Some(next) = next.filter(|n| !expired(now, *n)) else {
        return Step::MintNext;
    };
    let switch_at = schedule.successor_starts(current);
    if now < switch_at {
        return Step::Wait(Duration::from_secs(switch_at - now));
    }
    if next_servable {
        Step::Switch
    } else {
        // A successor dated later than this switch: wait until its validity starts.
        Step::Wait(Duration::from_secs(next - BACKDATE.as_secs() - now))
    }
}

#[cfg(test)]
#[path = "schedule_tests.rs"]
mod tests;
