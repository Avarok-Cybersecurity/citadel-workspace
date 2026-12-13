//! When the loopback certificate is minted, when its successor is, and when the agent switches.
//!
//! A page pins the certificate by hash (`serverCertificateHashes`), and browsers accept such a
//! certificate only while it is at most two weeks long. So the agent rotates, with an overlap: it
//! mints the next certificate while the current one is still served and announces both hashes to
//! every live page, then switches a few days later. A page opened at least once between the mint
//! and the switch already holds the hash the agent switches to.
//!
//! Pure over its inputs (SBIO): the driver hands in the clock and the two slots.

use std::time::Duration;

const HOUR: Duration = Duration::from_secs(3600);

/// The owner's schedule (2026-12-12): next minted around day 7, switch around day 10.
pub const PRODUCTION: Schedule = Schedule {
    mint_next_after: Duration::from_secs(7 * 24 * 3600),
    switch_after: Duration::from_secs(10 * 24 * 3600),
};

/// A certificate's validity starts this long before it is minted, so a clock a little behind the
/// browser's does not see it as not yet valid.
pub const BACKDATE: Duration = HOUR;

/// The whole validity period, backdating included: inside the browsers' two-week limit, with an
/// hour to spare for the limit being measured to the second.
pub const VALIDITY: Duration = Duration::from_secs(14 * 24 * 3600 - 3600);

/// How long after minting a certificate stops being usable.
pub fn usable_for() -> Duration {
    VALIDITY - BACKDATE
}

/// Ages at which the next certificate is minted and the agent switches to it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Schedule {
    pub mint_next_after: Duration,
    pub switch_after: Duration,
}

impl Schedule {
    /// A schedule whose steps come in order and before the served certificate expires.
    pub fn new(mint_next_after: Duration, switch_after: Duration) -> Result<Self, String> {
        if mint_next_after >= switch_after {
            return Err(format!(
                "the next certificate must be minted ({mint_next_after:?}) before the switch ({switch_after:?})"
            ));
        }
        if switch_after >= usable_for() {
            return Err(format!(
                "the switch ({switch_after:?}) must come before the served certificate expires ({:?})",
                usable_for()
            ));
        }
        Ok(Self {
            mint_next_after,
            switch_after,
        })
    }
}

/// What the driver does next.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    /// No usable certificate to serve: mint one and serve it at once. Pages need a new link.
    MintFresh,
    /// Mint the successor and announce its hash beside the served one.
    MintNext,
    /// Serve the successor; it becomes current and there is no next until the next mint.
    Switch,
    /// Nothing to do for this long.
    Wait(Duration),
}

/// Age of a certificate minted at `minted_unix` at `now_unix`; `None` if minted in the future,
/// which a clock moved backwards produces, and which is treated as unusable.
fn age(now_unix: u64, minted_unix: u64) -> Option<Duration> {
    now_unix.checked_sub(minted_unix).map(Duration::from_secs)
}

fn usable(now_unix: u64, minted_unix: Option<u64>) -> Option<Duration> {
    age(now_unix, minted_unix?).filter(|a| *a < usable_for())
}

/// The step for the certificates minted at `current` and `next` (Unix seconds), at `now`.
pub fn next_step(
    schedule: &Schedule,
    now_unix: u64,
    current: Option<u64>,
    next: Option<u64>,
) -> Step {
    let next_usable = usable(now_unix, next).is_some();
    let Some(current_age) = usable(now_unix, current) else {
        return if next_usable {
            Step::Switch
        } else {
            Step::MintFresh
        };
    };
    if next.is_some() && !next_usable {
        // A successor that cannot be served is replaced, not switched to.
        return Step::MintNext;
    }
    if current_age >= schedule.switch_after {
        return if next_usable {
            Step::Switch
        } else {
            Step::MintNext
        };
    }
    if !next_usable && current_age >= schedule.mint_next_after {
        return Step::MintNext;
    }
    let due = if next_usable {
        schedule.switch_after
    } else {
        schedule.mint_next_after
    };
    Step::Wait(due - current_age)
}

#[cfg(test)]
#[path = "schedule_tests.rs"]
mod tests;
