//! Keeping the network watch open for the shell: one that ended or would not open is opened
//! again when `WatchRestarts` says, and a restart loop is alerted when it says. Each reopen it
//! schedules, and the open that ends them, is kept for the account's windows (`take_reports`).

use super::policy::SupervisorPolicy;
use super::ports::{NetworkWatch, NetworkWatchSource};
use super::shell::LOG;
use super::types::{Input, Millis, NetworkChange, SupervisorEvent};
use super::watch_restarts::{RestartLoop, WatchRestarts};
use citadel_sdk::logging::{error, warn};
use futures::future::BoxFuture;
use futures::FutureExt;
use std::sync::Arc;

pub(super) struct Watch {
    source: Arc<dyn NetworkWatchSource>,
    current: Option<Box<dyn NetworkWatch>>,
    restarts: WatchRestarts,
    reopen_at: Option<Millis>,
    /// Reopens scheduled since the watch was last open.
    retries: u32,
    reports: Vec<SupervisorEvent>,
}

impl Watch {
    pub fn open(
        source: Arc<dyn NetworkWatchSource>,
        policy: &SupervisorPolicy,
        now: Millis,
    ) -> Self {
        let mut watch = Self {
            source,
            current: None,
            restarts: WatchRestarts::new(policy),
            reopen_at: None,
            retries: 0,
            reports: Vec::new(),
        };
        watch.try_open(now);
        watch
    }

    /// Whether a watch is open now.
    fn try_open(&mut self, now: Millis) -> bool {
        self.reopen_at = None;
        match self.source.open() {
            Ok(watch) => {
                self.restarts.opened(now);
                self.current = Some(watch);
                if self.retries > 0 {
                    let attempt = std::mem::take(&mut self.retries);
                    self.reports
                        .push(SupervisorEvent::WatchRestored { attempt });
                }
                true
            }
            Err(err) => {
                warn!(target: LOG, "the network watch could not be opened: {err}");
                self.schedule(now);
                false
            }
        }
    }

    pub fn ended(&mut self, now: Millis) {
        warn!(target: LOG, "the network watch ended; opening it again");
        self.current = None;
        self.schedule(now);
    }

    fn schedule(&mut self, now: Millis) {
        let restart = self.restarts.ended(now);
        if let Some(RestartLoop { restarts, window }) = restart.alert {
            error!(
                target: LOG,
                "the network watch restarted {restarts} times within {} s; address changes may be going unnoticed",
                window.as_secs()
            );
        }
        self.reopen_at = Some(restart.at);
        self.retries = self.retries.saturating_add(1);
        self.reports.push(SupervisorEvent::WatchRetry {
            attempt: self.retries,
            next_in: restart.at.since(now),
        });
    }

    /// What the windows have not yet been told, oldest first.
    pub fn take_reports(&mut self) -> Vec<SupervisorEvent> {
        std::mem::take(&mut self.reports)
    }

    pub fn reopen_at(&self) -> Option<Millis> {
        self.reopen_at
    }

    /// A change may have come while nothing was watching, so a reopen counts as one.
    pub fn reopen(&mut self, now: Millis) -> Vec<Input> {
        if self.try_open(now) {
            vec![Input::NetworkChanged {
                now,
                change: NetworkChange::MaybeBack,
            }]
        } else {
            Vec::new()
        }
    }

    pub fn next_change(&mut self) -> BoxFuture<'_, Option<NetworkChange>> {
        match &mut self.current {
            Some(watch) => watch.next_change(),
            None => futures::future::pending().boxed(),
        }
    }
}
