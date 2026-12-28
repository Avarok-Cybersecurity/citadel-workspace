//! The path one traffic class of one peer connection should take, kept over time (P3 core).
//! [`should_switch`] decides once; this keeps what it needs between decisions: how long the path
//! in use has been in use, how long it has been below its floor, a pin, and the reason for the
//! selection the user is shown. Pure: the shell observes the paths, passes the time, and carries
//! out the move it is asked for. Pins (owner decision, 2026-12-16): per peer and traffic class, held by the caller for the
//! session. A pinned path is never left for another, even while it fails; the selection then
//! carries a warning. Unpinning returns to automatic selection, which keeps the path in use while
//! it works ("if it works, don't fix it").

use std::time::Duration;

use super::{
    should_switch, Candidate, CurrentPath, Decision, PathHealth, PathRanking, PathState,
    PathSwitchConfig, PathView, RankedPath, SelectReason, SelectWarning, Selection, Step,
    TrafficClass,
};

/// The selection state of one traffic class of one connection.
#[derive(Clone, Debug)]
pub struct PathSelector {
    traffic: TrafficClass,
    pin: Option<RankedPath>,
    published: Option<Selection>,
    /// The path in use at the last step, and since when.
    current: Option<(RankedPath, Duration)>,
    breach_since: Option<Duration>,
    /// The move last asked for, and why, to name the reason when the path arrives there.
    intent: Option<(RankedPath, SelectReason)>,
    /// A pin or an unpin not yet reflected in a step.
    pin_event: Option<SelectReason>,
}

impl PathSelector {
    pub fn new(traffic: TrafficClass) -> Self {
        let (pin, published, current, breach_since, intent, pin_event) = Default::default();
        Self {
            traffic,
            pin,
            published,
            current,
            breach_since,
            intent,
            pin_event,
        }
    }

    pub fn traffic(&self) -> TrafficClass {
        self.traffic
    }

    pub fn pinned(&self) -> Option<RankedPath> {
        self.pin
    }

    /// Holds `path` for this class until [`Self::unpin`].
    pub fn pin(&mut self, path: RankedPath) {
        self.pin = Some(path);
        self.pin_event = Some(SelectReason::Pinned);
    }

    /// Returns the class to automatic selection.
    pub fn unpin(&mut self) {
        if self.pin.take().is_some() {
            self.pin_event = Some(SelectReason::Unpinned);
        }
    }

    /// The decision for `current` among `others`, at `now`.
    pub fn step(
        &mut self,
        now: Duration,
        current: &PathView,
        others: &[PathView],
        ranking: &PathRanking,
        cfg: &PathSwitchConfig,
    ) -> Step {
        let moved = self.current.is_none_or(|(path, _)| path != current.path);
        let reason = self.arrival_reason(current.path, moved);
        if moved {
            self.current = Some((current.path, now));
            self.breach_since = None;
        }
        let in_use_for = self
            .current
            .map_or(Duration::ZERO, |(_, since)| now - since);
        let floor = cfg.floors.of(self.traffic);
        let breaching = floor.breached_by(&current.measurement.quality(Duration::ZERO));
        self.breach_since = breaching.then(|| self.breach_since.unwrap_or(now));
        let below_for = self
            .breach_since
            .map_or(Duration::ZERO, |since| now - since);
        let (move_to, warning) = match self.pin {
            Some(pin) => self.pinned_step(pin, current, others, below_for >= cfg.sustain),
            None => self.auto_step(current, others, in_use_for, below_for, ranking, cfg),
        };
        let kept = self.published.map_or(SelectReason::Initial, |s| s.reason);
        let selection = Selection {
            path: current.path,
            pinned: self.pin.is_some(),
            reason: reason.unwrap_or(kept),
            warning,
        };
        let changed = self.published != Some(selection);
        self.published = Some(selection);
        Step {
            selection,
            changed,
            move_to,
        }
    }

    /// Why the selection changed, when it did: a pin event, or the path having moved.
    fn arrival_reason(&mut self, path: RankedPath, moved: bool) -> Option<SelectReason> {
        let pin_event = self.pin_event.take();
        if !moved {
            return pin_event;
        }
        if self.pin == Some(path) {
            return Some(SelectReason::Pinned);
        }
        Some(match self.intent.take() {
            Some((to, why)) if to == path => why,
            _ if self.published.is_none() => SelectReason::Initial,
            // The path moved without this selector asking: the one it was on was lost.
            _ => SelectReason::Failed,
        })
    }

    fn pinned_step(
        &mut self,
        pin: RankedPath,
        current: &PathView,
        others: &[PathView],
        below_floor: bool,
    ) -> (Option<RankedPath>, Option<SelectWarning>) {
        self.intent = None;
        if current.path == pin {
            let warning = match current.health {
                PathHealth::Failed => Some(SelectWarning::PinnedPathFailing),
                _ if below_floor => Some(SelectWarning::PinnedPathBelowFloor),
                _ => None,
            };
            return (None, warning);
        }
        let failing = others
            .iter()
            .find(|v| v.path == pin)
            .is_none_or(|v| v.health != PathHealth::Working);
        self.intent = Some((pin, SelectReason::Pinned));
        (
            Some(pin),
            failing.then_some(SelectWarning::PinnedPathFailing),
        )
    }

    fn auto_step(
        &mut self,
        current: &PathView,
        others: &[PathView],
        in_use_for: Duration,
        below_for: Duration,
        ranking: &PathRanking,
        cfg: &PathSwitchConfig,
    ) -> (Option<RankedPath>, Option<SelectWarning>) {
        let state = |v: &PathView, held: Duration| PathState {
            path: Candidate {
                class: v.path,
                quality: v.measurement.quality(held),
            },
            health: v.health,
        };
        let candidates: Vec<PathState> = others
            .iter()
            .map(|v| state(v, v.measurement.measured_for))
            .collect();
        let held = CurrentPath {
            state: state(current, below_for),
            in_use_for,
        };
        match should_switch(&held, &candidates, self.traffic, ranking, cfg) {
            Decision::Stay => {
                self.intent = None;
                (None, None)
            }
            Decision::Switch { to, reason } => {
                self.intent = Some((to, SelectReason::from(reason)));
                (Some(to), None)
            }
            Decision::NoAlternative { .. } => {
                self.intent = None;
                // Said only of paths that were tried: one never offered is not one that failed.
                let tried = others.iter().any(|v| v.health == PathHealth::Failed);
                (None, tried.then_some(SelectWarning::NoWorkingAlternative))
            }
        }
    }
}

#[cfg(test)]
#[path = "path_selector_pin_tests.rs"]
mod pin_tests;
#[cfg(test)]
#[path = "path_selector_sim.rs"]
mod sim;
#[cfg(test)]
#[path = "path_selector_tests.rs"]
mod tests;
