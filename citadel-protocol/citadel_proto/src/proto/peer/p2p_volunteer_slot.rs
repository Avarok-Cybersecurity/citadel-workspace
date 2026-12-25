//! What path selection sees of a pair's route through a volunteer, held ready for a move to take
//! (VOLUNTEER-RELAY.md §2.6): which volunteer forwards it, the classes it granted, whether it is
//! winding down, and the route's own measurement, read from its QUIC connection's counters for
//! as long as it is held. A route not yet measured is unmeasured, which the owner's rule never
//! selects automatically. The route itself (its stream) is held by the pair's link, not here.

use std::sync::atomic::{AtomicBool, Ordering};

use citadel_io::time::Instant;
use citadel_io::tokio::sync::watch;
use citadel_io::Mutex;
use citadel_types::proto::volunteer::TunnelRoute;
use citadel_types::proto::{LinkEstimator, PathClasses};
use serde::{Deserialize, Serialize};

use super::p2p_path::{P2pPath, P2pPathCell};

#[derive(Debug, Default)]
struct HeldState {
    /// The volunteer forwarding the held route, and the classes it granted.
    held: Option<(u64, PathClasses)>,
    closing: bool,
    estimate: LinkEstimator,
    /// Bumped whenever the held route changes, so the reader of an earlier one stops.
    epoch: u64,
}

/// What one end tells the other of the route it holds through `forwarder`: whether its
/// selection wants it. The stage runs only once both ends want the same route.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct RouteWant {
    pub(crate) forwarder: u64,
    pub(crate) wanted: bool,
}

pub(crate) struct VolunteerSlot {
    state: Mutex<HeldState>,
    /// Whether this end's selection wants the route through a volunteer: set each tick by the
    /// class that governs the connection, held or not.
    wanted: AtomicBool,
    /// What this end tells the peer, derived from the held route and `wanted` on each change.
    mine: watch::Sender<Option<RouteWant>>,
    /// What the peer last told this end.
    pub(super) theirs: Mutex<Option<RouteWant>>,
    /// The volunteer forwarding the route a PeerRelay stage last took.
    carrying: Mutex<Option<u64>>,
    /// The pair's volunteer link, set only when both ends are at the gate: a WebRTC route frames
    /// its datagrams and becomes the pair's leg only while one is here (`webrtc_path::candidate`).
    pub(crate) link: Mutex<Option<super::volunteer::link::VolunteerLink>>,
    pub(crate) vpn: super::p2p_volunteer_vpn::VolunteerVpnState,
    origin: Instant,
}

impl Default for VolunteerSlot {
    fn default() -> Self {
        Self {
            state: Mutex::default(),
            wanted: AtomicBool::new(false),
            mine: watch::Sender::new(None),
            theirs: Mutex::new(None),
            carrying: Mutex::new(None),
            link: Mutex::new(None),
            vpn: Default::default(),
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
        drop(state);
        self.announce();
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
        drop(state);
        self.announce();
    }

    /// A PeerRelay stage took the held route: it is no longer held, and its volunteer now
    /// carries the connection whenever its path is [`P2pPath::PeerRelay`].
    #[cfg_attr(
        target_family = "wasm",
        expect(dead_code, reason = "a browser's pairs run no manager")
    )]
    pub(crate) fn taken(&self) {
        *self.carrying.lock() = self.forwarder();
        self.cleared();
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
        self.announce();
    }

    /// What this end tells the peer, as it changes.
    #[cfg_attr(
        target_family = "wasm",
        expect(dead_code, reason = "a browser's pairs exchange no route wants")
    )]
    pub(crate) fn mine(&self) -> watch::Receiver<Option<RouteWant>> {
        self.mine.subscribe()
    }

    /// The peer told this end what it wants of the route it holds.
    #[cfg_attr(
        target_family = "wasm",
        expect(dead_code, reason = "a browser's pairs exchange no route wants")
    )]
    pub(crate) fn peer_told(&self, theirs: RouteWant) {
        *self.theirs.lock() = Some(theirs);
    }

    /// Whether this end's next attempt runs the PeerRelay stage: both ends want the route this
    /// end holds, and it is not winding down. A session that never opted in holds none.
    pub(crate) fn takes_stage(&self) -> bool {
        self.wants_held() && self.peer_wants_held()
    }

    /// This end wants its held route and the peer has not agreed: the stage waits, and the
    /// connection keeps the path it is on.
    pub(crate) fn waiting_for_peer(&self) -> bool {
        self.wants_held() && !self.peer_wants_held()
    }

    fn wants_held(&self) -> bool {
        let state = self.state.lock();
        self.wanted.load(Ordering::Relaxed) && state.held.is_some() && !state.closing
    }

    fn peer_wants_held(&self) -> bool {
        let forwarder = self.forwarder();
        let theirs = *self.theirs.lock();
        theirs.is_some_and(|t| t.wanted && Some(t.forwarder) == forwarder)
    }

    fn announce(&self) {
        let forwarder = self.forwarder();
        let wanted = self.wanted.load(Ordering::Relaxed);
        let now = forwarder.map(|forwarder| RouteWant { forwarder, wanted });
        self.mine
            .send_if_modified(|told| std::mem::replace(told, now) != now);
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

impl P2pPathCell {
    /// The volunteer (by CID) forwarding this connection's route while its path is
    /// [`P2pPath::PeerRelay`]; `None` on every other path.
    pub fn volunteer_via(&self) -> Option<u64> {
        let on = self.get() == P2pPath::PeerRelay;
        on.then(|| *self.volunteer_slot().carrying.lock()).flatten()
    }
}

#[cfg(test)]
#[path = "p2p_volunteer_slot_tests.rs"]
mod tests;
