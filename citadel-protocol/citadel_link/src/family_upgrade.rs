//! One link's IPv6 upgrade (plan 18.3, 18.4): what its shell measures each tick, and what it does
//! with the measurement. Pure: the shell reads where the link runs, samples, moves and reports
//! back; this keeps the footing, the counts and the hold-down across ticks and heals.
//!
//! A link on IPv4 whose other end advertised an IPv6 address samples that address; once it
//! clears the bars it moves there. Once there, it samples the path it is on, and goes back to the
//! IPv4 address it came from when that turns clearly worse, then holds. A move that fails holds
//! the same way and leaves the link where it was. A heal puts the link back on its home footing
//! with its counts forgotten (the network that healed may not be the one that dropped), and its
//! hold standing: a heal never lets a flapping path straight back.

use crate::family::FamilyPolicy;
use crate::preference::{Decision, Footing, Sample, Standing};
use crate::Millis;
use std::net::SocketAddr;

/// What the link does after a sample.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum Move {
    Stay,
    /// Onto the IPv6 candidate.
    Up(SocketAddr),
    /// Back to the IPv4 address it came from.
    Back(SocketAddr),
}

/// One link's upgrade state.
#[derive(Clone, Debug)]
pub struct FamilyUpgrade {
    policy: FamilyPolicy,
    standing: Standing,
    /// `Some(home)` while the link runs on the IPv6 address it moved to from `home`.
    upgraded_from: Option<SocketAddr>,
}

impl FamilyUpgrade {
    pub fn new(policy: FamilyPolicy) -> Self {
        Self {
            policy,
            standing: Standing::default(),
            upgraded_from: None,
        }
    }

    pub fn policy(&self) -> &FamilyPolicy {
        &self.policy
    }

    /// The address to measure for a link running on `current`, whose other end advertised
    /// `addrs`: the IPv6 candidate while at home, the path it is on once upgraded. `None` when
    /// there is nothing to try (at home on IPv6 already, or no IPv6 advertised), or while a call
    /// holds the route and the policy waits for it to end.
    pub fn to_measure(
        &self,
        current: SocketAddr,
        addrs: &[SocketAddr],
        call_holds_route: bool,
    ) -> Option<SocketAddr> {
        if !self.policy.may_move(call_holds_route) {
            return None;
        }
        match self.upgraded_from {
            Some(_) => Some(current),
            None => self.policy.upgrade_candidate(&current, addrs),
        }
    }

    /// What to do after `sample` of `measured` (what [`Self::to_measure`] named), taken at `now`.
    pub fn decide(&mut self, measured: SocketAddr, sample: &Sample, now: Millis) -> Move {
        let footing = match self.upgraded_from {
            Some(_) => Footing::Upgraded,
            None => Footing::Home,
        };
        match (
            self.policy
                .bars
                .decide(&mut self.standing, footing, sample, now),
            self.upgraded_from,
        ) {
            (Decision::Upgrade, None) => Move::Up(measured),
            (Decision::FallBack, Some(home)) => Move::Back(home),
            _ => Move::Stay,
        }
    }

    /// How a move the link made from `from` went, at `now`. Arriving home holds; a failed move
    /// holds and leaves the footing as it was.
    pub fn moved(&mut self, from: SocketAddr, made: Move, ok: bool, now: Millis) {
        match (made, ok) {
            (Move::Up(_), true) => self.upgraded_from = Some(from),
            (Move::Back(_), true) => {
                self.upgraded_from = None;
                self.standing.hold(&self.policy.bars, now);
            }
            (Move::Stay, _) => {}
            (_, false) => self.standing.hold(&self.policy.bars, now),
        }
    }

    /// The link healed: it runs on whatever its heal dialled, at home.
    pub fn healed(&mut self) {
        self.upgraded_from = None;
        self.standing.healed();
    }

    pub fn is_held(&self, now: Millis) -> bool {
        self.standing.is_held(now)
    }

    pub fn is_upgraded(&self) -> bool {
        self.upgraded_from.is_some()
    }
}

#[cfg(test)]
#[path = "family_upgrade_tests.rs"]
pub(crate) mod tests;
