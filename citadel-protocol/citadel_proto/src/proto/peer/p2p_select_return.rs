//! When a call goes back to a direct route. A direct route that stopped answering during a call
//! was replaced by a relayed one at once (`link::p2p::follow`), after a pause as short as a
//! radio's dropout, and a relay costs its operator what it carries. So the pair tries a direct
//! route again, make-before-break: the relayed one stays until the new one is proven.
//!
//! The first try waits for `PathSwitchConfig::min_stay`, and each one after it twice as long as
//! the last, whether it brought the pair back or not: a direct route that keeps failing, or keeps
//! being lost, is tried ever less often. A call's end starts the waits anew.

use std::time::Duration;

use citadel_types::proto::{PathRanking, RankedPath, TrafficClass};

use super::p2p_return::next_wait;

/// What the selection sees of a relayed route at one look.
#[derive(Clone, Copy)]
pub(crate) struct Relayed {
    /// Whether a call holds the connection.
    pub(crate) in_call: bool,
    /// Whether the current route is a relayed one that stands in for a direct one found dead.
    pub(crate) stands_in: bool,
    /// Whether a direct route is wanted before it, and can be tried.
    pub(crate) direct_first: bool,
}

pub(crate) struct ReturnToDirect {
    first_wait: Duration,
    wait: Duration,
    /// When the current route began to stand in, or was last tried to be left.
    since: Option<Duration>,
}

impl ReturnToDirect {
    pub(crate) fn new(first_wait: Duration) -> Self {
        Self {
            first_wait,
            wait: first_wait,
            since: None,
        }
    }

    /// Whether to try a direct route `now`.
    pub(crate) fn is_due(&mut self, now: Duration, route: Relayed) -> bool {
        if !route.in_call {
            *self = Self::new(self.first_wait);
            return false;
        }
        if !route.stands_in || !route.direct_first {
            self.since = None;
            return false;
        }
        if now - *self.since.get_or_insert(now) < self.wait {
            return false;
        }
        self.since = Some(now);
        self.wait = next_wait(self.wait);
        true
    }
}

/// Whether a call's `ranking` has a direct route before `current`.
pub(crate) fn prefers_direct(ranking: &PathRanking, current: RankedPath) -> bool {
    let place = |path| ranking.position(path, TrafficClass::Unreliable);
    place(RankedPath::Direct) < place(current)
}

#[cfg(test)]
#[path = "p2p_select_return_tests.rs"]
mod tests;
