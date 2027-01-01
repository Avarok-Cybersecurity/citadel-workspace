//! When a client's heal attempts run. [`next_attempt`] is the link policy's schedule, pure;
//! [`HealWakes`] ends a wait early when the application says the network may be back
//! (`NodeRequest::WakeHeal`): the next attempt runs at once, and the waits start over from the
//! first.
//!
//! A wake has bounds, so a network that comes and goes cannot turn into a stream of resumes:
//! woken attempts start at least [`WAKE_GAP`] apart, and for one `resume.per` after a wake every
//! attempt keeps the session's attempts under the resumes the policy lets a server take. A wake
//! starts the count towards `heal.max_attempts` over, never the time since the drop: the grace
//! ends a heal however often it is woken.

use crate::proto::link::Millis;
use citadel_io::tokio::sync::Notify;
use citadel_link::{Clock, LinkPolicy, Role};
use futures::FutureExt;
use std::collections::VecDeque;
use std::time::Duration;

/// The least time between the starts of two attempts that wakes brought forward.
const WAKE_GAP: Duration = Duration::from_secs(5);

/// When heal attempt `attempt` (1-based) may start, the previous one having ended at `now`, for a
/// link that dropped at `dropped`; `None` once the policy gives up: past its attempt cap, or at a
/// start no earlier than the reattach grace (or `give_up_after`, if sooner) after the drop.
pub(crate) fn next_attempt(
    policy: &LinkPolicy,
    dropped: Millis,
    now: Millis,
    attempt: u32,
) -> Option<Millis> {
    if policy.heal.max_attempts.is_some_and(|max| attempt > max) {
        return None;
    }
    let at = now.after(policy.heal_wait(attempt, Role::Leader));
    in_time(policy, dropped, at).then_some(at)
}

fn in_time(policy: &LinkPolicy, dropped: Millis, at: Millis) -> bool {
    let limit = policy
        .heal
        .give_up_after
        .map_or(policy.reattach_grace, |after| {
            after.min(policy.reattach_grace)
        });
    at < dropped.after(limit)
}

/// The next attempt of a heal.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) struct Planned {
    /// Its place in the schedule, 1-based: a wake puts it back to the first.
    pub(crate) step: u32,
    pub(crate) at: Millis,
    woken: bool,
}

impl Planned {
    /// A step taken up where a resume sent ahead left it, due now.
    pub(crate) fn carried(step: u32, now: Millis) -> Self {
        Self {
            step,
            at: now,
            woken: false,
        }
    }
}

/// A session's wakes, and what bounds them: kept for the session, as a server counts its resumes.
#[derive(Default)]
pub(crate) struct HealWakes {
    /// Holds one wake until a wait or a plan takes it, so one heard during an attempt is kept.
    signal: Notify,
    recent: citadel_io::Mutex<Recent>,
}

#[derive(Default)]
struct Recent {
    /// The latest attempts' starts, oldest first: no more of them than [`allowed`].
    starts: VecDeque<Millis>,
    /// When the latest wake was heard.
    heard: Option<Millis>,
    /// When the latest woken attempt started.
    woken: Option<Millis>,
}

/// How many attempts may start within one `resume.per`: one fewer than a server takes.
fn allowed(policy: &LinkPolicy) -> usize {
    (policy.resume.burst as usize).saturating_sub(1).max(1)
}

impl Recent {
    /// The earliest start, no sooner than `at`, with room for it among the latest attempts.
    fn room(&self, policy: &LinkPolicy, at: Millis) -> Millis {
        match self.starts.len().checked_sub(allowed(policy)) {
            Some(oldest) => at.max(self.starts[oldest].after(policy.resume.per)),
            None => at,
        }
    }

    fn heard_lately(&self, policy: &LinkPolicy, now: Millis) -> bool {
        self.heard
            .is_some_and(|heard| now < heard.after(policy.resume.per))
    }

    fn started(&mut self, policy: &LinkPolicy, plan: Planned, now: Millis) {
        self.starts.push_back(now);
        while self.starts.len() > allowed(policy) {
            let _ = self.starts.pop_front();
        }
        if plan.woken {
            self.woken = Some(now);
        }
    }
}

impl HealWakes {
    /// The network may be back: a heal that is waiting tries now, and one whose attempt is
    /// running tries again as soon as that attempt fails.
    pub(crate) fn wake(&self, now: Millis) {
        self.recent.lock().heard = Some(now);
        self.signal.notify_one();
    }

    /// Forgets a wake no heal took: it was about a link that is no longer the one healing.
    pub(crate) fn forget(&self) {
        let _ = self.signal.notified().now_or_never();
    }

    /// The attempt at `step`, the previous one having ended at `now`; `None` when none follows.
    pub(crate) fn plan(
        &self,
        policy: &LinkPolicy,
        dropped: Millis,
        now: Millis,
        step: u32,
    ) -> Option<Planned> {
        let scheduled = next_attempt(policy, dropped, now, step).map(|at| {
            let recent = self.recent.lock();
            match recent.heard_lately(policy, now) {
                true => recent.room(policy, at),
                false => at,
            }
        });
        let scheduled = scheduled
            .filter(|at| in_time(policy, dropped, *at))
            .map(|at| Planned {
                step,
                at,
                woken: false,
            });
        match self.signal.notified().now_or_never() {
            Some(()) => self.woken(policy, dropped, now, scheduled),
            None => scheduled,
        }
    }

    /// `plan` after a wake at `now`: the first step again, as soon as the bounds allow. A `plan`
    /// that starts no later than that is kept: it answers the wake too.
    fn woken(
        &self,
        policy: &LinkPolicy,
        dropped: Millis,
        now: Millis,
        plan: Option<Planned>,
    ) -> Option<Planned> {
        let at = {
            let recent = self.recent.lock();
            let spaced = recent
                .woken
                .map_or(now, |last| now.max(last.after(WAKE_GAP)));
            recent.room(policy, spaced)
        };
        match plan {
            Some(plan) if plan.at <= at => Some(plan),
            _ if !in_time(policy, dropped, at) => plan,
            _ => Some(Planned {
                step: 1,
                at,
                woken: true,
            }),
        }
    }

    /// `plan` starts at `now` whatever its time was: the network the last attempt used is gone.
    pub(crate) fn started_early(&self, policy: &LinkPolicy, plan: Planned, now: Millis) {
        self.recent.lock().started(policy, plan, now);
    }

    /// Waits for `plan`, or sooner for a wake, and returns the attempt that starts now.
    pub(crate) async fn due(
        &self,
        policy: &LinkPolicy,
        clock: &dyn Clock,
        dropped: Millis,
        mut plan: Planned,
    ) -> Planned {
        loop {
            citadel_io::tokio::select! {
                biased;
                () = self.signal.notified() => {
                    plan = self
                        .woken(policy, dropped, clock.now(), Some(plan))
                        .unwrap_or(plan);
                }
                () = clock.sleep_until(plan.at) => {
                    self.recent.lock().started(policy, plan, clock.now());
                    return plan;
                }
            }
        }
    }
}

#[cfg(test)]
#[path = "heal_schedule_tests.rs"]
mod tests;

#[cfg(all(test, not(target_family = "wasm")))]
#[path = "heal_wake_tests.rs"]
mod wake_tests;
