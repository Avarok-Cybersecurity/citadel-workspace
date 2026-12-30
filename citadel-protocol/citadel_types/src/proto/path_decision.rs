//! Whether a connection should leave the path it is on, and for which (owner refinement,
//! 2026-12-16: "if it works, don't fix it"). Pure; P3 drives switching with it.
//!
//! A working path at or above its traffic class's floor is kept, even when a higher-ranked path
//! has come back. A switch is NEEDED only when the path fails, is drained (the relay shutting
//! down, a volunteer withdrawing, a cap reached, a policy change), or stays below its floor for
//! `PathSwitchConfig::sustain`; for a little loss alone, only for a path measured to lose less.
//! The replacement is then the best of every other working path, up
//! or down the ranking, by [`rank`] (static order, measured quality past the margins), preferring
//! paths that meet the floor. With `opportunistic_upgrade`, a healthy path in use for `min_stay`
//! is also left for one better by the margins, never for its class's last resort.

use std::time::Duration;

use super::path_rank::clears_margins;
use super::{
    rank, Candidate, MeasuredQuality, PathRanking, PathSwitchConfig, QualityFloor, RankedPath,
    TrafficClass,
};

/// Why a path is being taken out of service while it still works.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DrainReason {
    RelayShuttingDown,
    VolunteerWithdrawing,
    CapReached,
    PolicyChange,
}

/// Whether a path can carry traffic.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PathHealth {
    Working,
    Failed,
    Draining(DrainReason),
}

/// A path and its health.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PathState {
    pub path: Candidate,
    pub health: PathHealth,
}

/// A path that loses more than this, in percent, is left for one whose loss nobody has measured.
/// Below it a call's sound is still whole (it is sent twice), and a line that loses a part of all it
/// carries loses it on every path that runs over it.
const LOSS_TO_ESCAPE_PCT: f64 = 10.0;

/// The path in use, and for how long.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CurrentPath {
    pub state: PathState,
    pub in_use_for: Duration,
}

/// Why a switch is made.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SwitchReason {
    Failed,
    BelowFloor,
    Demanded(DrainReason),
    /// Opportunistic: the path worked, another was better by the margins.
    Upgrade,
}

/// What to do.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Decision {
    Stay,
    Switch {
        to: RankedPath,
        reason: SwitchReason,
    },
    /// A switch is needed and no other working path exists.
    NoAlternative {
        reason: SwitchReason,
    },
}

/// The decision for `current`, given every other path's state, for `traffic`.
pub fn should_switch(
    current: &CurrentPath,
    candidates: &[PathState],
    traffic: TrafficClass,
    ranking: &PathRanking,
    cfg: &PathSwitchConfig,
) -> Decision {
    let floor = cfg.floors.of(traffic);
    let usable: Vec<&Candidate> = candidates
        .iter()
        .filter(|c| c.health == PathHealth::Working && c.path.class != current.state.path.class)
        .map(|c| &c.path)
        .collect();
    if let Some(reason) = needed(current, floor, cfg) {
        let mut usable = usable;
        if reason == SwitchReason::BelowFloor && loses_a_little(&current.state.path.quality, floor)
        {
            usable.retain(|c| c.quality.loss_pct.is_some() && !breaches(&c.quality, floor));
            if usable.is_empty() {
                return Decision::Stay;
            }
        }
        return match best(&usable, &[], traffic, floor, ranking, cfg) {
            Some(to) => Decision::Switch {
                to: to.class,
                reason,
            },
            None => Decision::NoAlternative { reason },
        };
    }
    if !cfg.opportunistic_upgrade || current.in_use_for < cfg.min_stay {
        return Decision::Stay;
    }
    let held = &current.state.path.quality;
    let better: Vec<&Candidate> = usable
        .into_iter()
        .filter(|c| !breaches(&c.quality, floor) && clears_margins(held, &c.quality, cfg))
        .filter(|c| ranking.last_resort(traffic) != Some(c.class))
        .collect();
    // The path in use still works, so it is a rival a volunteer must beat (`volunteer_rule`).
    match best(
        &better,
        &[&current.state.path],
        traffic,
        floor,
        ranking,
        cfg,
    ) {
        Some(to) => Decision::Switch {
            to: to.class,
            reason: SwitchReason::Upgrade,
        },
        None => Decision::Stay,
    }
}

/// Why the current path must be left, if it must.
fn needed(
    current: &CurrentPath,
    floor: &QualityFloor,
    cfg: &PathSwitchConfig,
) -> Option<SwitchReason> {
    let quality = &current.state.path.quality;
    match current.state.health {
        PathHealth::Failed => Some(SwitchReason::Failed),
        PathHealth::Draining(why) => Some(SwitchReason::Demanded(why)),
        PathHealth::Working => (breaches(quality, floor) && quality.held_for >= cfg.sustain)
            .then_some(SwitchReason::BelowFloor),
    }
}

/// Whether loss is all that is wrong, and no more than [`LOSS_TO_ESCAPE_PCT`] of it.
fn loses_a_little(q: &MeasuredQuality, floor: &QualityFloor) -> bool {
    let past = floor.breaches(q);
    !past.rtt && !past.jitter && q.loss_pct.is_some_and(|loss| loss <= LOSS_TO_ESCAPE_PCT)
}

/// Whether any measured figure is past the floor.
fn breaches(q: &MeasuredQuality, floor: &QualityFloor) -> bool {
    floor.breached_by(q)
}

/// The best of `candidates`: those meeting the floor first, then by [`rank`]. A volunteer path
/// is a candidate only when measured best (`volunteer_rule`) against the other candidates and
/// every working path in `rivals` that is not one.
fn best<'a>(
    candidates: &[&'a Candidate],
    rivals: &[&Candidate],
    traffic: TrafficClass,
    floor: &QualityFloor,
    ranking: &PathRanking,
    cfg: &PathSwitchConfig,
) -> Option<&'a Candidate> {
    super::volunteer_rule::admissible(candidates, rivals, cfg)
        .into_iter()
        .min_by(|a, b| {
            breaches(&a.quality, floor)
                .cmp(&breaches(&b.quality, floor))
                .then_with(|| rank(a, b, traffic, ranking, cfg))
        })
}

#[cfg(test)]
#[path = "path_decision_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "path_decision_media_tests.rs"]
mod media_tests;
