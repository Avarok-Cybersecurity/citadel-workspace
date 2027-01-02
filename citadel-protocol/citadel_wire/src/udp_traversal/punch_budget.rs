//! How long a hole punch may take, and how that time is split between its attempts.

use crate::udp_traversal::udp_hole_puncher::MAX_RETRIES;
use citadel_types::proto::Family;
use std::time::Duration;

/// Which families' sockets punch, and when.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum PunchFamilies {
    /// IPv6 at once; IPv4 after `ipv4_after` when an IPv6 socket punches beside it, else at once.
    Both { ipv4_after: Duration },
    /// This family alone: a pair moving its direct route onto it, or holding the other back
    /// (plan 18.4). Nothing of this family to punch fails the attempt at once.
    Only(Family),
}

impl PunchFamilies {
    /// When a socket of `family` starts punching; `None`: it does not. `ipv6_tried`: an IPv6
    /// socket with a candidate punches beside it.
    pub fn start_after(self, family: Family, ipv6_tried: bool) -> Option<Duration> {
        match (self, family) {
            (PunchFamilies::Only(only), _) if only != family => None,
            (PunchFamilies::Both { ipv4_after }, Family::V4) if ipv6_tried => Some(ipv4_after),
            _ => Some(Duration::ZERO),
        }
    }
}

/// How long a hole punch may take: [`MAX_RETRIES`] attempts of [`PunchBudget::attempt`] each,
/// with opening the control stream counted against the whole.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct PunchBudget {
    attempt: Duration,
    ipv6_head_start: Duration,
    /// The one family that punches, when only one does ([`PunchBudget::only`]).
    only: Option<Family>,
    stops_without_udp: bool,
}

impl PunchBudget {
    /// Both families start at once: what a node with no family policy (a legacy one) does.
    pub const NO_IPV6_HEAD_START: Duration = citadel_types::proto::NO_IPV6_HEAD_START;

    /// `ipv6_head_start`: how long the IPv4 sockets wait before punching, when an IPv6 socket
    /// punches beside them (`FamilyPolicy::ipv6_head_start`, plan 18).
    pub const fn per_attempt(attempt: Duration, ipv6_head_start: Duration) -> Self {
        Self {
            attempt,
            ipv6_head_start,
            only: None,
            stops_without_udp: false,
        }
    }

    /// The same budget, punching `family` alone (plan 18.4): a direct route moving onto IPv6
    /// has nothing to gain from IPv4, and a pair holding IPv6 back punches IPv4 alone.
    pub const fn only(self, family: Family) -> Self {
        Self {
            only: Some(family),
            ..self
        }
    }

    /// Whether a punch in which an end has no UDP is tried once only (`without_udp`): when `both`
    /// ends stop there. A peer that does not would wait out its other attempts alone.
    pub const fn stopping_without_udp(self, both: bool) -> Self {
        Self {
            stops_without_udp: both,
            ..self
        }
    }

    pub(crate) fn stops_without_udp(&self) -> bool {
        self.stops_without_udp
    }

    /// Every attempt inside a stage of `stage`, which also has to hold what follows a punch (the
    /// readiness sync and a handshake over the punched socket): the stage is split into one slice
    /// per attempt and one for that. Both peers derive the same split from the same stage, so a
    /// retry runs on both or on neither.
    pub fn within_stage(stage: Duration, ipv6_head_start: Duration) -> Self {
        Self::per_attempt(stage / (MAX_RETRIES as u32 + 1), ipv6_head_start)
    }

    pub fn attempt(&self) -> Duration {
        self.attempt
    }

    pub fn ipv6_head_start(&self) -> Duration {
        self.ipv6_head_start
    }

    pub fn families(&self) -> PunchFamilies {
        match self.only {
            Some(family) => PunchFamilies::Only(family),
            None => PunchFamilies::Both {
                ipv4_after: self.ipv6_head_start,
            },
        }
    }

    pub fn total(&self) -> Duration {
        self.attempt.saturating_mul(MAX_RETRIES as u32)
    }
}

#[cfg(test)]
mod tests {
    use super::{PunchBudget, MAX_RETRIES};
    use std::time::Duration;

    /// Every attempt fits the stage with a slice to spare for what follows the punch. The
    /// previous fixed 20 s attempts against a 30 s stage meant the third never ran, and either
    /// end could find the stage over while the other still retried.
    #[test]
    fn every_attempt_fits_inside_the_stage_with_room_for_the_handshake() {
        for secs in [1, 5, 30, 60] {
            let stage = Duration::from_secs(secs);
            let budget = PunchBudget::within_stage(stage, PunchBudget::NO_IPV6_HEAD_START);
            assert!(
                budget.total() + budget.attempt() <= stage,
                "stage {stage:?}"
            );
            assert_eq!(budget.total(), budget.attempt() * MAX_RETRIES as u32);
            assert!(budget.attempt() > Duration::ZERO, "stage {stage:?}");
        }
    }

    /// A one-family budget keeps its time and names its family; an ordinary one punches both,
    /// IPv4 after the head start.
    #[test]
    fn a_one_family_budget_punches_that_family_alone() {
        use super::{Family, PunchFamilies};
        let head_start = Duration::from_millis(250);
        let budget = PunchBudget::within_stage(Duration::from_secs(30), head_start);
        assert_eq!(
            budget.families(),
            PunchFamilies::Both {
                ipv4_after: head_start
            }
        );
        for family in [Family::V6, Family::V4] {
            let only = budget.only(family);
            assert_eq!(only.families(), PunchFamilies::Only(family));
            assert_eq!(
                (only.attempt(), only.total()),
                (budget.attempt(), budget.total())
            );
        }
    }
}
