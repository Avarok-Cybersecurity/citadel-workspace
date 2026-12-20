//! Ordering two candidate paths for one traffic class: the static [`PathRanking`] first, and
//! measured quality over it only past [`PathSwitchConfig`]'s margins. Pure; P3 drives switching
//! with it (docs/plans/network-topology/DESIGN.md §5.2). `min_stay` is not here: it is about the
//! path in use, not about which of two paths is better, and P3 applies it to the incumbent.

use std::cmp::Ordering;
use std::time::Duration;

use super::{PathRanking, PathSwitchConfig, RankedPath, TrafficClass};

/// What has been measured of a path. A figure not yet measured is `None`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct MeasuredQuality {
    /// The smoothed round trip.
    pub rtt: Option<Duration>,
    /// Packet loss, in percent.
    pub loss_pct: Option<f64>,
    /// Variation of the round trip.
    pub jitter: Option<Duration>,
    /// How long the path has held these figures (within their smoothing).
    pub held_for: Duration,
}

impl MeasuredQuality {
    /// Nothing measured yet: the static order decides.
    pub const UNMEASURED: Self = Self {
        rtt: None,
        loss_pct: None,
        jitter: None,
        held_for: Duration::ZERO,
    };
}

/// A path that could carry the traffic: its class and what is known of it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Candidate {
    pub class: RankedPath,
    pub quality: MeasuredQuality,
}

/// `Less` when `a` should carry `traffic` rather than `b`, `Greater` when `b` should, `Equal` for
/// two paths of one class. The lower-ranked path wins only when both are measured and it has been
/// better by at least `switch.improvement_ratio` of the other's round trip AND by at least
/// `switch.min_improvement`, for at least `switch.sustain`, and is not its traffic's last resort
/// ([`PathRanking::last_resort`]).
pub fn rank(
    a: &Candidate,
    b: &Candidate,
    traffic: TrafficClass,
    ranking: &PathRanking,
    switch: &PathSwitchConfig,
) -> Ordering {
    let static_order = ranking
        .position(a.class, traffic)
        .cmp(&ranking.position(b.class, traffic));
    let (higher, lower) = match static_order {
        Ordering::Equal => return Ordering::Equal,
        Ordering::Less => (a, b),
        Ordering::Greater => (b, a),
    };
    if ranking.last_resort(traffic) == Some(lower.class) {
        return static_order;
    }
    match clears_margins(&higher.quality, &lower.quality, switch) {
        true => static_order.reverse(),
        false => static_order,
    }
}

/// Whether `challenger` has been better than `incumbent` by more than the hysteresis allows.
pub(super) fn clears_margins(
    incumbent: &MeasuredQuality,
    challenger: &MeasuredQuality,
    switch: &PathSwitchConfig,
) -> bool {
    let (Some(held), Some(better)) = (incumbent.rtt, challenger.rtt) else {
        return false;
    };
    let Some(saving) = held.checked_sub(better) else {
        return false;
    };
    saving >= switch.min_improvement
        && saving.as_secs_f64() >= held.as_secs_f64() * switch.improvement_ratio
        && challenger.held_for >= switch.sustain
}

#[cfg(test)]
#[path = "path_rank_tests.rs"]
mod tests;
