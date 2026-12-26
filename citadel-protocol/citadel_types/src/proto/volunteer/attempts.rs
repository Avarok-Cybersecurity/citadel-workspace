//! The requester's own limit on tunnel attempts (VOLUNTEER-RELAY.md §2.2): per target, at most
//! [`MAX_ATTEMPTS_PER_TARGET`] candidates in any [`ATTEMPT_WINDOW`], and at most
//! [`MAX_PARALLEL_ATTEMPTS`] at once. Bounds how hard one node can probe volunteers for a target.

use std::collections::{HashMap, VecDeque};
use std::time::Duration;

pub const ATTEMPT_WINDOW: Duration = Duration::from_secs(600);
pub const MAX_ATTEMPTS_PER_TARGET: usize = 3;
pub const MAX_PARALLEL_ATTEMPTS: usize = 2;

#[derive(Clone, Debug, Default)]
struct PerTarget {
    started: VecDeque<Duration>,
    in_flight: usize,
}

#[derive(Clone, Debug, Default)]
pub struct AttemptLimiter {
    targets: HashMap<u64, PerTarget>,
}

impl AttemptLimiter {
    /// Whether another attempt towards `target` may start at `now`; counts it when it may.
    pub fn begin(&mut self, target: u64, now: Duration) -> bool {
        let t = self.targets.entry(target).or_default();
        while t
            .started
            .front()
            .is_some_and(|s| now.saturating_sub(*s) >= ATTEMPT_WINDOW)
        {
            t.started.pop_front();
        }
        if t.started.len() >= MAX_ATTEMPTS_PER_TARGET || t.in_flight >= MAX_PARALLEL_ATTEMPTS {
            return false;
        }
        t.started.push_back(now);
        t.in_flight += 1;
        true
    }

    /// An attempt towards `target` ended, whatever its outcome. Its start still counts against
    /// the window.
    pub fn finish(&mut self, target: u64) {
        if let Some(t) = self.targets.get_mut(&target) {
            t.in_flight = t.in_flight.saturating_sub(1);
        }
    }

    pub fn in_flight(&self, target: u64) -> usize {
        self.targets.get(&target).map_or(0, |t| t.in_flight)
    }
}
