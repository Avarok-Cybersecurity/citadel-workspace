//! What path selection sees of a pair's route through a volunteer, held ready for a move to take
//! (VOLUNTEER-RELAY.md §2.6): which volunteer forwards it, the classes it granted, whether it is
//! winding down, and the route's own measurement, read from its QUIC connection's counters for
//! as long as it is held. A route not yet measured is unmeasured, which the owner's rule never
//! selects automatically. The route itself (its stream) is held by the pair's link, not here.

use std::sync::atomic::{AtomicBool, Ordering};

use citadel_io::time::Instant;
use citadel_io::Mutex;
use citadel_types::proto::volunteer::TunnelRoute;
use citadel_types::proto::{LinkEstimator, PathClasses};

#[derive(Debug, Default)]
struct HeldState {
    /// The volunteer forwarding the held route, and the classes it granted.
    held: Option<(u64, PathClasses)>,
    closing: bool,
    estimate: LinkEstimator,
    /// Bumped whenever the held route changes, so the reader of an earlier one stops.
    epoch: u64,
}

pub(crate) struct VolunteerSlot {
    state: Mutex<HeldState>,
    /// Whether this end's selection wants the route through a volunteer: set each tick by the
    /// class that governs the connection, held or not.
    wanted: AtomicBool,
    origin: Instant,
}

impl Default for VolunteerSlot {
    fn default() -> Self {
        Self {
            state: Mutex::default(),
            wanted: AtomicBool::new(false),
            origin: Instant::now(),
        }
    }
}

// By hand: the browser's `Mutex` has no `Debug`.
impl std::fmt::Debug for VolunteerSlot {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_tuple("VolunteerSlot")
            .field(&*self.state.lock())
            .finish()
    }
}

impl VolunteerSlot {
    /// A route through `forwarder`, granted `granted`, is now held. Returns its epoch.
    #[cfg_attr(
        target_family = "wasm",
        expect(
            dead_code,
            reason = "a browser holds no route through a volunteer until its links join (VR4)"
        )
    )]
    pub(crate) fn held(&self, forwarder: u64, granted: PathClasses) -> u64 {
        let mut state = self.state.lock();
        let epoch = state.epoch.wrapping_add(1);
        *state = HeldState {
            held: Some((forwarder, granted)),
            epoch,
            ..Default::default()
        };
        epoch
    }

    /// The held route is gone (taken by a move, or closed).
    #[cfg_attr(
        target_family = "wasm",
        expect(
            dead_code,
            reason = "a browser holds no route through a volunteer until its links join (VR4)"
        )
    )]
    pub(crate) fn cleared(&self) {
        let mut state = self.state.lock();
        let epoch = state.epoch.wrapping_add(1);
        *state = HeldState {
            epoch,
            ..Default::default()
        };
    }

    /// The volunteer is winding route `epoch` down.
    #[cfg_attr(
        not(test),
        expect(dead_code, reason = "no close notice reaches an end yet")
    )]
    pub(crate) fn closing(&self, epoch: u64) {
        let mut state = self.state.lock();
        if state.epoch == epoch && state.held.is_some() {
            state.closing = true;
        }
    }

    #[cfg_attr(not(test), expect(dead_code, reason = "relay health reads it (DP5)"))]
    pub(crate) fn forwarder(&self) -> Option<u64> {
        self.state.lock().held.map(|(forwarder, _)| forwarder)
    }

    /// Folds a reading of route `epoch` in. `false` once the route has changed (the reader stops).
    #[cfg_attr(
        target_family = "wasm",
        expect(
            dead_code,
            reason = "a browser holds no route through a volunteer until its links join (VR4)"
        )
    )]
    pub(crate) fn observe(
        &self,
        epoch: u64,
        reading: impl FnOnce(std::time::Duration) -> citadel_types::proto::LinkSample,
    ) -> bool {
        let now = self.origin.elapsed();
        let mut state = self.state.lock();
        if state.epoch != epoch || state.held.is_none() {
            return false;
        }
        state.estimate.observe(reading(now));
        true
    }

    /// What this end's selection now wants of the route through a volunteer.
    pub(crate) fn want(&self, wanted: bool) {
        self.wanted.store(wanted, Ordering::Relaxed);
    }

    /// Whether this end's next attempt runs the PeerRelay stage: its selection wants the route,
    /// and a route is held that is not winding down. A session that never opted in holds none.
    #[cfg_attr(
        target_family = "wasm",
        expect(dead_code, reason = "a browser's pairs run no manager")
    )]
    pub(crate) fn takes_stage(&self) -> bool {
        let state = self.state.lock();
        self.wanted.load(Ordering::Relaxed) && state.held.is_some() && !state.closing
    }

    /// The held route as selection sees it; `None` when no route is held.
    pub(crate) fn route(&self) -> Option<TunnelRoute> {
        let state = self.state.lock();
        let (_, granted) = state.held?;
        Some(TunnelRoute {
            granted,
            measurement: state.estimate.measurement(self.origin.elapsed()),
            closing: state.closing,
        })
    }
}

#[cfg(test)]
#[path = "p2p_volunteer_slot_tests.rs"]
mod tests;
