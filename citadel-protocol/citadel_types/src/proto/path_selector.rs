//! The path one traffic class of one peer connection should take, kept over time (P3 core).
//! [`should_switch`] decides once; this keeps what it needs between decisions: how long the path
//! in use has been in use, how long it has been below its floor, a pin, and the reason for the
//! selection the user is shown. Pure: the shell observes the paths, passes the time, and carries
//! out the move it is asked for.
//!
//! A pin is a preference (`path_selector_pin`), per peer and traffic class, held by the caller for
//! the session. Unpinning returns to automatic selection, which keeps the path in use while it
//! works ("if it works, don't fix it").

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
    /// Since when the pinned path has not worked.
    pin_out_since: Option<Duration>,
}

/// What one step looks at.
struct Look<'a> {
    now: Duration,
    current: &'a PathView,
    others: &'a [PathView],
    in_use_for: Duration,
    below_for: Duration,
    ranking: &'a PathRanking,
    cfg: &'a PathSwitchConfig,
}

/// What one step decides.
#[derive(Clone, Copy, Default)]
struct Verdict {
    move_to: Option<RankedPath>,
    warning: Option<SelectWarning>,
    overridden: bool,
}

impl PathSelector {
    pub fn new(traffic: TrafficClass) -> Self {
        let (pin, published, current, breach_since, intent, pin_event, pin_out_since) =
            Default::default();
        Self {
            traffic,
            pin,
            published,
            current,
            breach_since,
            intent,
            pin_event,
            pin_out_since,
        }
    }

    pub fn traffic(&self) -> TrafficClass {
        self.traffic
    }

    pub fn pinned(&self) -> Option<RankedPath> {
        self.pin
    }

    /// Prefers `path` for this class until [`Self::unpin`].
    pub fn pin(&mut self, path: RankedPath) {
        self.pin = Some(path);
        self.pin_out_since = None;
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
        let look = Look {
            now,
            current,
            others,
            in_use_for,
            below_for,
            ranking,
            cfg,
        };
        let verdict = match self.pin {
            Some(RankedPath::ServerRelay) if current.path != RankedPath::ServerRelay => {
                self.parked_later_step(&look)
            }
            Some(pin) => self.pinned_step(pin, &look),
            None => self.auto_step(&look),
        };
        let kept = self.published.map_or(SelectReason::Initial, |s| s.reason);
        let selection = Selection {
            path: current.path,
            pin: self.pin,
            overridden: verdict.overridden,
            reason: reason.unwrap_or(kept),
            warning: verdict.warning,
        };
        let changed = self.published != Some(selection);
        self.published = Some(selection);
        Step {
            selection,
            changed,
            move_to: verdict.move_to,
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

    fn auto_step(&mut self, look: &Look) -> Verdict {
        let state = |v: &PathView, held: Duration| PathState {
            path: Candidate {
                class: v.path,
                quality: v.measurement.quality(held),
            },
            health: v.health,
        };
        let candidates: Vec<PathState> = look
            .others
            .iter()
            .map(|v| state(v, v.measurement.measured_for))
            .collect();
        let held = CurrentPath {
            state: state(look.current, look.below_for),
            in_use_for: look.in_use_for,
        };
        match should_switch(&held, &candidates, self.traffic, look.ranking, look.cfg) {
            Decision::Stay => {
                self.intent = None;
                Verdict::default()
            }
            Decision::Switch { to, reason } => {
                self.intent = Some((to, SelectReason::from(reason)));
                Verdict {
                    move_to: Some(to),
                    ..Verdict::default()
                }
            }
            Decision::NoAlternative { .. } => {
                self.intent = None;
                // Said only of paths that were tried: one never offered is not one that failed.
                let tried = look.others.iter().any(|v| v.health == PathHealth::Failed);
                Verdict {
                    warning: tried.then_some(SelectWarning::NoWorkingAlternative),
                    ..Verdict::default()
                }
            }
        }
    }
}

#[path = "path_selector_pin.rs"]
mod pin;

#[cfg(test)]
#[path = "path_selector_pin_outage_tests.rs"]
mod pin_outage_tests;
#[cfg(test)]
#[path = "path_selector_pin_tests.rs"]
mod pin_tests;
#[cfg(test)]
#[path = "path_selector_sim.rs"]
mod sim;
#[cfg(test)]
#[path = "path_selector_tests.rs"]
mod tests;
