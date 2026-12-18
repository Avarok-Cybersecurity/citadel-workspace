//! A token bucket on the link clock: `burst` resumes at once, refilled at `burst` per `per`.
//! Integer arithmetic in units of `1 / burst` ms, so nothing rounds.

use crate::proto::link::Millis;
use std::time::Duration;

/// How many resume attempts a session may make (THREATS.md §2, step 4). Required wherever holds
/// are built: there is no default (Q16).
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) struct ResumeRate {
    pub(crate) burst: u32,
    pub(crate) per: Duration,
}

pub(crate) struct Bucket {
    /// Scaled tokens: one attempt costs `per` in ms.
    level: u128,
    at: Millis,
}

impl Bucket {
    pub(crate) fn full(rate: ResumeRate, now: Millis) -> Self {
        Self {
            level: Self::cap(rate),
            at: now,
        }
    }

    fn cap(rate: ResumeRate) -> u128 {
        u128::from(rate.burst) * rate.per.as_millis()
    }

    /// Takes one attempt at `now`; false when the bucket is empty.
    pub(crate) fn take(&mut self, rate: ResumeRate, now: Millis) -> bool {
        let elapsed = u128::from(now.0.saturating_sub(self.at.0));
        self.at = Millis(self.at.0.max(now.0));
        self.level = (self.level + elapsed * u128::from(rate.burst)).min(Self::cap(rate));
        let cost = rate.per.as_millis();
        let taken = self.level >= cost;
        if taken {
            self.level -= cost;
        }
        taken
    }
}
