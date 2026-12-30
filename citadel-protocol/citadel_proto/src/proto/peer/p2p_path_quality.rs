//! What is known of a P2P connection's current route besides its kind: which TURN relay carries it
//! (by name, when this end allocated it) and its smoothed round trip. Replaced whenever the route
//! is, so it never describes a route the connection has left.

use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use citadel_io::time::Instant;
use citadel_io::tokio::sync::watch;
use citadel_io::Mutex;
#[cfg(not(target_family = "wasm"))]
use citadel_types::proto::LinkSample;
use citadel_types::proto::{LinkEstimator, PathMeasurement};
use citadel_wire::udp_traversal::turn_relay::{
    AllocationSample, RelayChoice, TurnRelayIdentity, TurnTransport,
};

use super::p2p_path::P2pPathCell;

/// What a route brings when it attaches.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct RouteQuality {
    /// The relay this end allocated on, for a TURN route, and the race that chose it.
    pub(crate) relay: RelayChoice,
    /// A first round-trip sample, e.g. the QUIC handshake's.
    pub(crate) rtt: Option<Duration>,
}

impl RouteQuality {
    pub(crate) const UNKNOWN: Self = Self {
        relay: RelayChoice {
            relay: None,
            transport: None,
            samples: Vec::new(),
            owner: None,
        },
        rtt: None,
    };
}

/// The current route's relay choice and running estimate, and which attach this is.
pub(crate) struct PathQuality {
    state: Mutex<RouteState>,
    /// The estimate's clock: readings are timed from here.
    origin: Instant,
    /// How many routes attached: a route replaced by another of the same kind (a TURN route made
    /// again on another relay) changes no status, so what reads the route's relay waits on this.
    attaches: watch::Sender<u64>,
    /// The peer's datagrams that arrived, whatever route brought them.
    arrivals: AtomicU64,
}

#[derive(Debug, Default)]
struct RouteState {
    relay: RelayChoice,
    estimate: LinkEstimator,
    /// Bumped by every attach, so a sampler of an earlier route stops.
    epoch: u64,
    /// The largest datagram the route carries, as its transport last said (it changes with path
    /// MTU discovery); `None` until read, and on a route without datagrams.
    max_datagram: Option<usize>,
    /// The route is a WebRTC data channel (a browser's direct route), not QUIC.
    webrtc: bool,
}

impl Default for PathQuality {
    fn default() -> Self {
        Self {
            state: Mutex::default(),
            origin: Instant::now(),
            attaches: watch::Sender::new(0),
            arrivals: AtomicU64::new(0),
        }
    }
}

// By hand: the browser's `Mutex` has no `Debug`.
impl std::fmt::Debug for PathQuality {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_tuple("PathQuality")
            .field(&*self.state.lock())
            .finish()
    }
}

impl PathQuality {
    /// Forgets the previous route's and starts from `quality`, on a QUIC route.
    pub(super) fn attach(&self, quality: RouteQuality) {
        self.attach_carried(quality, false);
    }

    /// [`Self::attach`], on a route carried by a WebRTC data channel when `webrtc`.
    pub(super) fn attach_carried(&self, quality: RouteQuality, webrtc: bool) {
        let now = self.now();
        let mut state = self.state.lock();
        let mut estimate = LinkEstimator::default();
        if let Some(sample) = quality.rtt {
            estimate.observe_rtt(now, sample);
        }
        state.relay = quality.relay;
        state.estimate = estimate;
        state.max_datagram = None;
        state.webrtc = webrtc;
        state.epoch = state.epoch.wrapping_add(1);
        drop(state);
        self.attaches.send_modify(|n| *n = n.wrapping_add(1));
    }

    /// Every attach from now on.
    #[cfg_attr(all(target_family = "wasm", not(feature = "vpn")), expect(dead_code))]
    pub(super) fn subscribe_attaches(&self) -> watch::Receiver<u64> {
        self.attaches.subscribe()
    }

    /// The route goes through `relay` now; it is the same route.
    pub(super) fn moved_under(&self, relay: RelayChoice) {
        self.state.lock().relay = relay;
    }

    /// How far the estimate's clock has run.
    pub(crate) fn now(&self) -> Duration {
        self.origin.elapsed()
    }
}

impl P2pPathCell {
    /// A datagram the peer sealed arrived.
    pub(crate) fn datagram_arrived(&self) {
        let _ = self.quality().arrivals.fetch_add(1, Ordering::Relaxed);
    }

    pub(crate) fn datagram_arrivals(&self) -> u64 {
        self.quality().arrivals.load(Ordering::Relaxed)
    }

    /// The TURN relay carrying the current route, by the name the application gave its server;
    /// `None` off TURN, when the peer allocated, or when the server was given no name.
    pub fn relay(&self) -> Option<TurnRelayIdentity> {
        self.quality().state.lock().relay.relay.clone()
    }

    /// Whose relays the current TURN route crosses, as the ends that allocated them said; `None`
    /// off TURN and when nobody spoke for them (`RelayChoice::owner`).
    pub(crate) fn relay_owner(&self) -> Option<citadel_types::proto::RelayClass> {
        self.quality().state.lock().relay.owner
    }

    /// How this end reaches [`Self::relay`]'s server; `None` off TURN, when the peer allocated,
    /// and where the browser does not say.
    pub fn relay_transport(&self) -> Option<TurnTransport> {
        self.quality().state.lock().relay.transport
    }

    /// How long each relay took to allocate in the race that chose the current TURN route: kept
    /// for the topology graph. Empty off TURN and when the peer allocated.
    pub fn relay_samples(&self) -> Vec<AllocationSample> {
        self.quality().state.lock().relay.samples.clone()
    }

    /// The current route's smoothed round trip; `None` until one was measured, and on the server
    /// relay.
    pub fn smoothed_rtt(&self) -> Option<Duration> {
        self.measurement().rtt
    }

    /// What the current route's own traffic says of it (round trip, jitter, loss, delivery
    /// rate); nothing on the server relay.
    pub fn measurement(&self) -> PathMeasurement {
        let quality = self.quality();
        quality.state.lock().estimate.measurement(quality.now())
    }

    /// Folds a round-trip `sample` of the current route into its average. The caller has checked,
    /// under the state lock, that the sample's route is the current one.
    pub(crate) fn observe_rtt(&self, sample: Duration) -> Duration {
        let quality = self.quality();
        let now = quality.now();
        let mut state = quality.state.lock();
        state.estimate.observe_rtt(now, sample);
        state.estimate.measurement(now).rtt.unwrap_or(sample)
    }

    /// Whether the current route is a WebRTC data channel rather than QUIC: what the network view
    /// names its transport. Found live: one was labelled "UDP (hole-punched)".
    pub fn on_webrtc(&self) -> bool {
        self.quality().state.lock().webrtc
    }

    /// The current route's largest datagram, as its sampler or its WebRTC leg last set it.
    pub(crate) fn max_datagram(&self) -> Option<usize> {
        self.quality().state.lock().max_datagram
    }

    /// Which attach the current route is; changes with every route.
    pub(crate) fn route_epoch(&self) -> u64 {
        self.quality().state.lock().epoch
    }

    /// Folds a reading of route `epoch`'s transport counters in, unless the route has changed
    /// since. `false` once it has: the reader should stop.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn observe_link(
        &self,
        epoch: u64,
        reading: impl FnOnce(Duration) -> LinkSample,
    ) -> bool {
        let quality = self.quality();
        let mut state = quality.state.lock();
        if state.epoch != epoch {
            return false;
        }
        state.estimate.observe(reading(quality.now()));
        true
    }

    /// Records route `epoch`'s largest datagram, unless the route has changed since.
    pub(crate) fn observe_datagram(&self, epoch: u64, max_datagram: Option<usize>) {
        let mut state = self.quality().state.lock();
        if state.epoch == epoch {
            state.max_datagram = max_datagram;
        }
    }
}

#[cfg(all(test, not(target_family = "wasm")))]
#[path = "p2p_path_quality_datagram_tests.rs"]
mod datagram_tests;

#[cfg(test)]
#[path = "p2p_path_quality_tests.rs"]
mod tests;
