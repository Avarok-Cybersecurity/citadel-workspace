//! When to reopen a network watch that ended or would not open, and when its restarts have
//! become a loop. Pure: the shell stamps the times and does what it is told.

use super::policy::{Backoff, SupervisorPolicy};
use super::types::Millis;
use std::collections::VecDeque;
use std::time::Duration;

/// More than `restarts` within `window`: address changes may be going unnoticed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct RestartLoop {
    pub restarts: usize,
    pub window: Duration,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Restart {
    /// When to open the watch again.
    pub at: Millis,
    /// Set on the restart that makes a loop, and on no other until the loop has ended.
    pub alert: Option<RestartLoop>,
}

pub(super) struct WatchRestarts {
    backoff: Backoff,
    loop_restarts: usize,
    window: Duration,
    attempts: u32,
    opened_at: Option<Millis>,
    /// When the watch ended, within the last `window`.
    ends: VecDeque<Millis>,
    alerted: bool,
}

impl WatchRestarts {
    pub fn new(policy: &SupervisorPolicy) -> Self {
        Self {
            backoff: policy.watch_restart,
            loop_restarts: usize::try_from(policy.watch_loop_restarts).unwrap_or(usize::MAX),
            window: policy.watch_loop_window,
            attempts: 0,
            opened_at: None,
            ends: VecDeque::new(),
            alerted: false,
        }
    }

    pub fn opened(&mut self, now: Millis) {
        self.opened_at = Some(now);
    }

    /// The watch ended, or could not be opened, at `now`.
    pub fn ended(&mut self, now: Millis) -> Restart {
        let window = self.window;
        if self
            .opened_at
            .take()
            .is_some_and(|opened| now.since(opened) > window)
        {
            self.attempts = 0;
        }
        self.ends.retain(|&end| now.since(end) < window);
        self.ends.push_back(now);
        let wait = self.backoff.nth(self.attempts);
        self.attempts = self.attempts.saturating_add(1);
        let looping = self.ends.len() > self.loop_restarts;
        let first = looping && !self.alerted;
        self.alerted = looping;
        Restart {
            at: now.after(wait),
            alert: first.then_some(RestartLoop {
                restarts: self.ends.len(),
                window,
            }),
        }
    }
}
