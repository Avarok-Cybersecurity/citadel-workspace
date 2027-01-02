//! What a connection's path cell knows of its warm standby route (topology P3c): a route a move
//! left, kept open and carrying nothing while a call holds the connection, so a lost route is
//! replaced by it at once (`state_container::warm_standby`) instead of by the server relay.
//!
//! Kept here: which path the standby is on and through which relay, whether that relay is being
//! drained, and what its own measurement says. The standby is measured only while a decision
//! could use the figure ([`probe_wanted`]): its measurement never moves a working route by itself,
//! since the selector reads candidates' figures only for a switch already needed, or for an
//! opportunistic upgrade (`should_switch`).

use citadel_io::time::Instant;
use citadel_io::Mutex;
use citadel_types::proto::{DrainReason, LinkEstimator, PathMeasurement};
use citadel_wire::udp_traversal::turn_relay::TurnRelayIdentity;

use super::p2p_path::{P2pPath, P2pRoute};

/// What decides whether the standby is measured.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct ProbeNeed {
    /// A standby route exists.
    pub(crate) standby: bool,
    /// A call holds the connection.
    pub(crate) call_held: bool,
    /// `PathSwitchConfig::opportunistic_upgrade`.
    pub(crate) opportunistic: bool,
    /// The current route must be left: it failed, is drained, or is below its class's floor.
    pub(crate) switch_needed: bool,
}

/// Whether the standby is measured: only when a decision can use the figure. A switch already
/// needed chooses among candidates by their figures; an opportunistic upgrade, which is off by
/// default, compares them during a call. Nothing else reads them, so nothing else measures.
pub(crate) fn probe_wanted(need: ProbeNeed) -> bool {
    need.standby && (need.switch_needed || (need.call_held && need.opportunistic))
}

#[derive(Debug, Default)]
struct StandbyState {
    route: Option<P2pRoute>,
    relay: Option<TurnRelayIdentity>,
    drained: Option<DrainReason>,
    estimate: LinkEstimator,
    /// Bumped whenever the standby changes, so the reader of an earlier one stops.
    epoch: u64,
    wanted: bool,
    /// How many readings the standby's measurement took, for its cost to be checked.
    reads: u64,
}

pub(crate) struct StandbySlot {
    state: Mutex<StandbyState>,
    origin: Instant,
}

impl Default for StandbySlot {
    fn default() -> Self {
        Self {
            state: Mutex::default(),
            origin: Instant::now(),
        }
    }
}

// By hand: the browser's `Mutex` has no `Debug`.
impl std::fmt::Debug for StandbySlot {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_tuple("StandbySlot")
            .field(&*self.state.lock())
            .finish()
    }
}

impl StandbySlot {
    /// `route`, through `relay` when this end allocated one, is now the standby. Returns its
    /// epoch.
    pub(crate) fn kept(&self, route: P2pRoute, relay: Option<TurnRelayIdentity>) -> u64 {
        let mut state = self.state.lock();
        let epoch = state.epoch.wrapping_add(1);
        *state = StandbyState {
            route: Some(route),
            relay,
            epoch,
            ..Default::default()
        };
        epoch
    }

    /// The standby's own connection moved onto `route` under it; it is the same standby.
    pub(crate) fn moved_under(&self, route: P2pRoute) {
        self.state.lock().route = Some(route);
    }

    /// The standby is gone (promoted, released, or ended).
    pub(crate) fn cleared(&self) {
        let mut state = self.state.lock();
        let epoch = state.epoch.wrapping_add(1);
        let reads = state.reads;
        *state = StandbyState {
            epoch,
            reads,
            ..Default::default()
        };
    }

    pub(crate) fn leg(&self) -> Option<P2pPath> {
        self.route().map(P2pRoute::path)
    }

    pub(crate) fn route(&self) -> Option<P2pRoute> {
        self.state.lock().route
    }

    pub(crate) fn drained(&self) -> Option<DrainReason> {
        self.state.lock().drained
    }

    /// Drains the standby when it rides `relay`; `true` when it did.
    pub(crate) fn drain_if_on(&self, relay: &TurnRelayIdentity, reason: DrainReason) -> bool {
        let mut state = self.state.lock();
        let on = state.route.is_some() && state.relay.as_ref() == Some(relay);
        if on {
            state.drained = Some(reason);
        }
        on
    }

    /// Sets whether the standby is measured; a measurement no longer wanted is forgotten, so a
    /// stale figure is never read.
    pub(crate) fn set_wanted(&self, wanted: bool) {
        let mut state = self.state.lock();
        if state.wanted && !wanted {
            state.estimate = LinkEstimator::default();
        }
        state.wanted = wanted;
    }

    #[cfg(test)]
    pub(crate) fn wanted(&self) -> bool {
        self.state.lock().wanted
    }

    /// Folds a reading of standby `epoch` in while it is wanted. `None` once the standby has
    /// changed (the reader stops); `Some(false)` when it was not wanted (nothing was read).
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn observe(
        &self,
        epoch: u64,
        reading: impl FnOnce(std::time::Duration) -> citadel_types::proto::LinkSample,
    ) -> Option<bool> {
        let now = self.origin.elapsed();
        let mut state = self.state.lock();
        if state.epoch != epoch {
            return None;
        }
        if !state.wanted {
            return Some(false);
        }
        state.estimate.observe(reading(now));
        state.reads += 1;
        Some(true)
    }

    /// The standby's measurement while it is wanted; nothing otherwise.
    pub(crate) fn measurement(&self) -> PathMeasurement {
        let state = self.state.lock();
        match state.wanted {
            true => state.estimate.measurement(self.origin.elapsed()),
            false => PathMeasurement::NONE,
        }
    }

    #[cfg(all(test, not(target_family = "wasm")))]
    pub(crate) fn reads(&self) -> u64 {
        self.state.lock().reads
    }
}

#[cfg(all(test, not(target_family = "wasm")))]
#[path = "p2p_standby_tests.rs"]
mod tests;
