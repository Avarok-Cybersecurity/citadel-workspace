//! What is known of a P2P connection's current route besides its kind: which TURN relay carries it
//! (by name, when this end allocated it) and its smoothed round trip. Replaced whenever the route
//! is, so it never describes a route the connection has left.

use std::time::Duration;

use citadel_io::time::Instant;
use citadel_io::Mutex;
#[cfg(not(target_family = "wasm"))]
use citadel_types::proto::LinkSample;
use citadel_types::proto::{LinkEstimator, PathMeasurement};
use citadel_wire::udp_traversal::turn_relay::{AllocationSample, RelayChoice, TurnRelayIdentity};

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
            samples: Vec::new(),
        },
        rtt: None,
    };
}

/// The current route's relay choice and running estimate, and which attach this is.
pub(crate) struct PathQuality {
    state: Mutex<RouteState>,
    /// The estimate's clock: readings are timed from here.
    origin: Instant,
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
    /// Forgets the previous route's and starts from `quality`.
    pub(super) fn attach(&self, quality: RouteQuality) {
        let now = self.now();
        let mut state = self.state.lock();
        let mut estimate = LinkEstimator::default();
        if let Some(sample) = quality.rtt {
            estimate.observe_rtt(now, sample);
        }
        state.relay = quality.relay;
        state.estimate = estimate;
        state.max_datagram = None;
        state.webrtc = false;
        state.epoch = state.epoch.wrapping_add(1);
    }

    /// How far the estimate's clock has run.
    pub(crate) fn now(&self) -> Duration {
        self.origin.elapsed()
    }
}

impl P2pPathCell {
    /// The TURN relay carrying the current route, by the name the application gave its server;
    /// `None` off TURN, when the peer allocated, or when the server was given no name.
    pub fn relay(&self) -> Option<TurnRelayIdentity> {
        self.quality().state.lock().relay.relay.clone()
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

    /// Marks the route just attached as a WebRTC data channel; the next attach clears it.
    pub(crate) fn mark_webrtc(&self) {
        self.quality().state.lock().webrtc = true;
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
mod tests {
    use super::RouteQuality;
    use crate::proto::peer::p2p_path::{P2pPath, P2pPathCell, P2pRoute};
    use citadel_wire::udp_traversal::turn_relay::{
        AllocationSample, RelayChoice, TurnRelayIdentity, TurnTransport,
    };
    use std::time::Duration;

    fn relay() -> TurnRelayIdentity {
        TurnRelayIdentity::new("Avarok relay 1", Some("US East".into())).unwrap()
    }

    fn choice() -> RelayChoice {
        RelayChoice {
            relay: Some(relay()),
            samples: vec![AllocationSample {
                relay: Some(relay()),
                priority: Some(0),
                transport: TurnTransport::Udp,
                elapsed: Duration::from_millis(31),
                allocated: true,
            }],
        }
    }

    #[test]
    fn a_turn_route_names_its_relay_until_the_route_is_lost() {
        let cell = P2pPathCell::server_relayed();
        assert_eq!((cell.relay(), cell.smoothed_rtt()), (None, None));
        let rx = cell.subscribe();
        let quality = RouteQuality {
            relay: choice(),
            rtt: Some(Duration::from_millis(48)),
        };
        cell.set_attached(
            P2pRoute::Turn {
                relayed_both: false,
            },
            quality,
        );
        assert!(rx.has_changed().unwrap());
        assert_eq!(cell.get(), P2pPath::Turn);
        assert_eq!(cell.relay(), Some(relay()));
        assert_eq!(cell.smoothed_rtt(), Some(Duration::from_millis(48)));
        assert_eq!(cell.relay_samples(), choice().samples);
        cell.fall_back_to_server_relay();
        assert_eq!((cell.relay(), cell.smoothed_rtt()), (None, None));
        assert!(cell.relay_samples().is_empty());
    }

    #[test]
    fn a_new_route_does_not_inherit_the_old_one_s_relay_or_round_trip() {
        let cell = P2pPathCell::server_relayed();
        let quality = RouteQuality {
            relay: choice(),
            rtt: Some(Duration::from_millis(48)),
        };
        cell.set_attached(P2pRoute::Turn { relayed_both: true }, quality);
        cell.set(P2pRoute::Direct);
        assert_eq!((cell.relay(), cell.smoothed_rtt()), (None, None));
    }

    #[test]
    fn later_samples_are_smoothed_into_the_route_s_round_trip() {
        let cell = P2pPathCell::server_relayed();
        let quality = RouteQuality {
            relay: Default::default(),
            rtt: Some(Duration::from_millis(40)),
        };
        cell.set_attached(P2pRoute::Direct, quality);
        assert_eq!(
            cell.observe_rtt(Duration::from_millis(200)),
            Duration::from_millis(60)
        );
        assert_eq!(cell.smoothed_rtt(), Some(Duration::from_millis(60)));
    }

    /// A WebRTC route is named so until the next attach, which may be QUIC.
    #[test]
    fn a_webrtc_route_is_named_until_the_route_moves() {
        let cell = P2pPathCell::server_relayed();
        cell.set_attached(P2pRoute::Direct, RouteQuality::default());
        assert!(!cell.on_webrtc(), "a QUIC route is not WebRTC");
        cell.set_attached(P2pRoute::Direct, RouteQuality::default());
        cell.mark_webrtc();
        assert!(cell.on_webrtc());
        cell.fall_back_to_server_relay();
        assert!(!cell.on_webrtc());
    }
}
