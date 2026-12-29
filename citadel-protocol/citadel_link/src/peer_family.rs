//! A peer pair's IPv6 upgrade, and its way back (plan 18.4). Pure: the shell reads where the
//! route runs and what it measures, asks for the direct move this returns, and comes back the
//! next tick to see where the move left the route.
//!
//! - **The move.** A pair whose two ends found an external IPv6 address, on a direct route over
//!   IPv4 or on a relay it may leave, asks for a direct route over IPv6, punched over IPv6 alone.
//!   A peer advertises no address to measure beforehand, so the punch decides whether it may
//!   move. Nothing here leaves a relay for IPv4: the one IPv4 try an IPv6 route owes is the
//!   selection's, at its breach.
//! - **The comparison.** A route that moved onto IPv6 from IPv4 is held to what the IPv4 route
//!   measured just before the move: for its first `upgrade_after` samples it must stay within the
//!   upgrade margins (no worse), and after that it goes back once it is clearly worse by the
//!   fallback margins and counts. Going back is the mirror move, punched over IPv4 alone. The
//!   comparison waits for a call, as the move does.
//! - **The hold.** A punch onto IPv6 that fails, a move back, and a floor breach on IPv6 (the
//!   selector's, `breached`) each earn an IPv6 hold. While it stands, the move onto IPv6 is not
//!   asked for, and every direct punch, a heal's or a return from a relay that happens anyway,
//!   uses IPv4 alone ([`PeerIpv6Upgrade::ipv6_held`]). It doubles each time it is earned again,
//!   up to the policy's cap, and returns to its base once a route on IPv6 has held for
//!   `hold_reset_after`.
//!
//! A move still under way at the next tick counts as failed: if it lands, the route is where it
//! was asked to go anyway, and the hold only delays the next try.

use crate::family::FamilyPolicy;
use crate::preference::{Decision, Footing, Measure, Sample, Standing};
use crate::{Family, Millis};
use std::time::Duration;

/// Where the pair's route runs.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum PeerOn {
    Direct(Family),
    /// A TURN route, which a sideways move can leave for a direct one.
    Relay,
    /// The server relay, a volunteer's route, or between routes: nothing to ask.
    Other,
}

/// What the shell sees of the pair at a tick.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct PeerRoute {
    pub on: PeerOn,
    /// The pair can carry the move: a managed pair with moves, both ends reading the ask.
    pub movable: bool,
    /// A call holds the route.
    pub call_holds: bool,
    /// No pin keeps the pair on its relay, and its plan permits a direct route.
    pub relay_may_leave: bool,
    /// Both ends found an external IPv6 address: nothing is asked of IPv6 otherwise.
    pub ipv6_on_both: bool,
    /// The route's latest smoothed round trip, and its loss per thousand, when known.
    pub rtt: Option<Duration>,
    pub loss_permille: Option<u16>,
    /// The selector found the direct route over IPv6 below its floor since the last tick.
    pub breached: bool,
}

/// One hold: until when, and how many times running it was earned.
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
struct Hold {
    until: Option<Millis>,
    earned: u32,
}

impl Hold {
    fn earn(&mut self, policy: &FamilyPolicy, now: Millis) {
        self.earned = self.earned.saturating_add(1);
        self.until = Some(now.after(policy.hold_for(self.earned)));
    }

    fn is_held(&self, now: Millis) -> bool {
        self.until.is_some_and(|until| now < until)
    }
}

/// One pair's upgrade state.
#[derive(Clone, Debug)]
pub struct PeerIpv6Upgrade {
    policy: FamilyPolicy,
    /// The fallback counts, against the IPv4 route's last round trip.
    standing: Standing,
    /// What the IPv4 direct route last measured: what a move onto IPv6 is held to.
    baseline: Option<Duration>,
    ipv6: Hold,
    /// Where the route was, and the family asked for, at the last ask.
    asked: Option<(PeerOn, Family)>,
    /// Samples left in the trial of a route that moved onto IPv6 from IPv4; `None` when the route
    /// is not such a route, `Some(0)` once it passed.
    trial: Option<u32>,
    on_ipv6_since: Option<Millis>,
}

impl PeerIpv6Upgrade {
    pub fn new(policy: FamilyPolicy) -> Self {
        Self {
            policy,
            standing: Standing::default(),
            baseline: None,
            ipv6: Hold::default(),
            asked: None,
            trial: None,
            on_ipv6_since: None,
        }
    }

    pub fn policy(&self) -> &FamilyPolicy {
        &self.policy
    }

    /// Whether every direct punch of the pair uses IPv4 alone now.
    pub fn ipv6_held(&self, now: Millis) -> bool {
        self.ipv6.is_held(now)
    }

    /// The family of the direct move to ask for now, the pair being as `route` says at `now`.
    pub fn step(&mut self, route: PeerRoute, now: Millis) -> Option<Family> {
        self.settle(route.on, now);
        if route.breached {
            self.ipv6.earn(&self.policy, now);
            self.trial = None;
        }
        self.reset_after_holding(route.on, now);
        let ask = match self.policy.may_move(route.call_holds) && route.movable {
            true => self
                .compare(&route, now)
                .or_else(|| self.upgrade(&route, now)),
            false => None,
        };
        self.asked = ask.map(|family| (route.on, family));
        ask
    }

    /// Where the last ask left the route.
    fn settle(&mut self, on: PeerOn, now: Millis) {
        let Some((from, family)) = self.asked.take() else {
            return;
        };
        let landed = on == PeerOn::Direct(family);
        match (family, from, landed) {
            (Family::V6, PeerOn::Direct(Family::V4), true) => {
                self.trial = Some(self.policy.bars.upgrade_after)
            }
            (Family::V6, _, false) => self.ipv6.earn(&self.policy, now),
            _ => {}
        }
    }

    fn reset_after_holding(&mut self, on: PeerOn, now: Millis) {
        if on != PeerOn::Direct(Family::V6) {
            self.on_ipv6_since = None;
            return;
        }
        let since = *self.on_ipv6_since.get_or_insert(now);
        if now.0.saturating_sub(since.0) >= self.policy.hold_reset_after.as_millis() as u64 {
            self.ipv6.earned = 0;
        }
    }

    /// The move back, when the route on IPv6 fails its comparison with the IPv4 baseline.
    fn compare(&mut self, route: &PeerRoute, now: Millis) -> Option<Family> {
        if route.on == PeerOn::Direct(Family::V4) {
            self.baseline = route.rtt.or(self.baseline);
            let sample = Sample {
                current_rtt: route.rtt,
                candidate: None,
            };
            let _ = self
                .policy
                .bars
                .decide(&mut self.standing, Footing::Home, &sample, now);
            return None;
        }
        // A route not measured yet gives no verdict either way.
        let (PeerOn::Direct(Family::V6), Some(left), Some(rtt)) = (route.on, self.trial, route.rtt)
        else {
            return None;
        };
        let worse = match left {
            0 => {
                let sample = sample(route);
                let decided =
                    self.policy
                        .bars
                        .decide(&mut self.standing, Footing::Upgraded, &sample, now);
                decided == Decision::FallBack
            }
            _ => !self.no_worse(rtt, route.loss_permille),
        };
        if !worse {
            self.trial = Some(left.saturating_sub(1));
            return None;
        }
        self.trial = None;
        self.ipv6.earn(&self.policy, now);
        Some(Family::V4)
    }

    /// Within the upgrade margins of the IPv4 baseline. Loss that could not be told is not held
    /// against the route; a missing baseline cannot be, since a trial starts only from IPv4.
    fn no_worse(&self, rtt: Duration, loss_permille: Option<u16>) -> bool {
        let bars = &self.policy.bars;
        let near = self
            .baseline
            .is_none_or(|base| rtt <= base + bars.upgrade_rtt_margin);
        near && loss_permille.is_none_or(|loss| loss <= bars.upgrade_max_loss_permille)
    }

    /// The move onto IPv6, from a direct route over IPv4 or a relay the pair may leave.
    fn upgrade(&self, route: &PeerRoute, now: Millis) -> Option<Family> {
        let ipv6 = route.ipv6_on_both && !self.ipv6.is_held(now);
        let from = match route.on {
            PeerOn::Direct(Family::V4) => true,
            PeerOn::Relay => route.relay_may_leave,
            _ => false,
        };
        (ipv6 && from).then_some(Family::V6)
    }
}

fn sample(route: &PeerRoute) -> Sample {
    Sample {
        current_rtt: route.rtt,
        candidate: route.rtt.map(|rtt| Measure {
            rtt,
            loss_permille: route.loss_permille,
        }),
    }
}

#[cfg(test)]
#[path = "peer_family_tests.rs"]
mod tests;
