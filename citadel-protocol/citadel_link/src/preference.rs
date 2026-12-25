//! Whether a link moves onto a candidate path, and when it goes back: the motion both the
//! WebTransport upgrade and the IPv6 upgrade make, along different axes. Pure: the shell measures
//! and moves; this reads samples and says what to do.
//!
//! The current path is the floor. A candidate is taken only once it has measured good (its round
//! trip within `upgrade_rtt_margin` of home's, its loss known and at most
//! `upgrade_max_loss_permille`) `upgrade_after` times running. Once on it, the link goes home
//! after `fallback_after` degraded samples running, then stays home for `hold_down`; a move that
//! failed holds the same way. The fallback bar is no stricter than the upgrade bar, so a path
//! sitting at the line does not flap.

use crate::Millis;
use std::time::Duration;

/// The bars a candidate path must clear, and the hold that stops a flap.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct PreferenceBars {
    /// The candidate's round trip may exceed home's by at most this to be taken.
    pub upgrade_rtt_margin: Duration,
    /// Its loss may be at most this many per thousand to be taken; an unknown loss is not good.
    pub upgrade_max_loss_permille: u16,
    /// Good samples running before the link moves onto it.
    pub upgrade_after: u32,
    /// Upgraded, a round trip above home's by more than this is degraded.
    pub fallback_rtt_margin: Duration,
    /// Upgraded, a loss above this many per thousand is degraded.
    pub fallback_max_loss_permille: u16,
    /// Degraded samples running before the link goes home.
    pub fallback_after: u32,
    /// After going home, or a move that failed, no move onto the candidate for this long.
    pub hold_down: Duration,
}

/// Why a set of bars was refused.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum BarsError {
    /// The fallback bar is stricter than the upgrade bar: a path at the line would flap.
    FallbackStricterThanUpgrade,
    /// A count of zero: the policy would act on no sample.
    ZeroCount,
    /// A hold-down of zero: nothing stops a flap.
    ZeroHoldDown,
}

impl PreferenceBars {
    pub fn validate(&self) -> Result<(), BarsError> {
        if self.fallback_rtt_margin < self.upgrade_rtt_margin
            || self.fallback_max_loss_permille < self.upgrade_max_loss_permille
        {
            return Err(BarsError::FallbackStricterThanUpgrade);
        }
        if self.upgrade_after == 0 || self.fallback_after == 0 {
            return Err(BarsError::ZeroCount);
        }
        if self.hold_down.is_zero() {
            return Err(BarsError::ZeroHoldDown);
        }
        Ok(())
    }
}

/// Where the link stands.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum Footing {
    /// On the path it first came by.
    Home,
    /// On the candidate.
    Upgraded,
}

/// One measurement of the candidate path.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct Measure {
    pub rtt: Duration,
    /// Per thousand; `None` when it could not be told.
    pub loss_permille: Option<u16>,
}

/// One round of measurement.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct Sample {
    /// The link's own round trip over whichever path carries it; `None` when unanswered.
    pub current_rtt: Option<Duration>,
    /// The candidate's figures; `None` when it could not be measured.
    pub candidate: Option<Measure>,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum Decision {
    Stay,
    /// Move onto the candidate.
    Upgrade,
    /// Go home.
    FallBack,
}

/// One link's standing under a set of bars.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Standing {
    good: u32,
    degraded: u32,
    /// Home's latest round trip: what the candidate is held against.
    home_rtt: Option<Duration>,
    held_until: Option<Millis>,
}

impl Standing {
    /// The link went home, or a move failed: no move before `now` plus the hold-down.
    pub fn hold(&mut self, bars: &PreferenceBars, now: Millis) {
        self.held_until = Some(now.after(bars.hold_down));
        self.good = 0;
        self.degraded = 0;
    }

    /// The link healed: the network may not be the one that dropped, so what was counted is
    /// forgotten. A hold stands; it is what stops a flap.
    pub fn healed(&mut self) {
        self.good = 0;
        self.degraded = 0;
        self.home_rtt = None;
    }

    pub fn is_held(&self, now: Millis) -> bool {
        self.held_until.is_some_and(|until| now < until)
    }
}

impl PreferenceBars {
    /// What to do after `sample`, taken at `now` while the link stands on `footing`.
    pub fn decide(
        &self,
        standing: &mut Standing,
        footing: Footing,
        sample: &Sample,
        now: Millis,
    ) -> Decision {
        match footing {
            Footing::Home => self.at_home(standing, sample, now),
            Footing::Upgraded => self.upgraded(standing, sample),
        }
    }

    fn at_home(&self, standing: &mut Standing, sample: &Sample, now: Millis) -> Decision {
        standing.degraded = 0;
        if sample.current_rtt.is_some() {
            standing.home_rtt = sample.current_rtt;
        }
        let good = match (sample.candidate, standing.home_rtt) {
            (Some(candidate), Some(home)) => {
                candidate
                    .loss_permille
                    .is_some_and(|loss| loss <= self.upgrade_max_loss_permille)
                    && candidate.rtt <= home + self.upgrade_rtt_margin
            }
            _ => false,
        };
        standing.good = if good { standing.good + 1 } else { 0 };
        if standing.is_held(now) || standing.good < self.upgrade_after {
            return Decision::Stay;
        }
        standing.good = 0;
        Decision::Upgrade
    }

    fn upgraded(&self, standing: &mut Standing, sample: &Sample) -> Decision {
        standing.good = 0;
        let slow = match (sample.current_rtt, standing.home_rtt) {
            (Some(rtt), Some(home)) => rtt > home + self.fallback_rtt_margin,
            (None, _) => true,
            (Some(_), None) => false,
        };
        let lossy = match sample.candidate {
            Some(candidate) => candidate
                .loss_permille
                .is_some_and(|loss| loss > self.fallback_max_loss_permille),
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
#[path = "preference_tests.rs"]
mod tests;
