//! When a connection that carries a VPN goes back from a relayed route to a direct one (the
//! owner's rule, 2026-12-31): when its relay takes no more (`link::p2p::relay_room`), so that it
//! has room for those who have no other way, or when the person picks the direct line (a pin,
//! which the selector carries out). Not because a direct route has come back.
//!
//! The relayed route stays until the direct one is proven, and is kept when there is none: a full
//! relay still carries what it has. Each try waits longer than the last (`p2p_return::next_wait`),
//! whether it brought the pair back or not, so a direct route that keeps being lost is taken ever
//! less often. The waits start anew once no VPN wants the connection.

use std::time::Duration;

use super::p2p_return::next_wait;

/// What the selection sees at one look.
#[derive(Clone, Copy)]
pub(crate) struct OnRelay {
    pub(crate) carries_vpn: bool,
    /// The relay under the current route said it takes no more.
    pub(crate) full: bool,
    /// Whether a direct route is wanted before the current one, and can be tried.
    pub(crate) direct_first: bool,
}

pub(crate) struct OffFullRelay {
    first_wait: Duration,
    wait: Duration,
    tried: Option<Duration>,
}

impl OffFullRelay {
    /// `first_wait`: from the first try to the second.
    pub(crate) fn new(first_wait: Duration) -> Self {
        Self {
            first_wait,
            wait: first_wait,
            tried: None,
        }
    }

    /// Whether to try a direct route `now`.
    pub(crate) fn is_due(&mut self, now: Duration, route: OnRelay) -> bool {
        if !route.carries_vpn {
            *self = Self::new(self.first_wait);
            return false;
        }
        let rests = self.tried.is_some_and(|tried| now - tried < self.wait);
        if !route.full || !route.direct_first || rests {
            return false;
        }
        if self.tried.replace(now).is_some() {
            self.wait = next_wait(self.wait);
        }
        true
    }
}

#[cfg(test)]
#[path = "p2p_select_full_relay_tests.rs"]
mod tests;
