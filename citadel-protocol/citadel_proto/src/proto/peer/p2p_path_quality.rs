//! What is known of a P2P connection's current route besides its kind: which TURN relay carries it
//! (by name, when this end allocated it) and its smoothed round trip. Replaced whenever the route
//! is, so it never describes a route the connection has left.

use std::time::Duration;

use citadel_io::Mutex;
use citadel_types::proto::SmoothedRtt;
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

#[derive(Default)]
pub(crate) struct PathQuality(Mutex<(RelayChoice, SmoothedRtt)>);

// By hand: the browser's `Mutex` has no `Debug`.
impl std::fmt::Debug for PathQuality {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let (choice, rtt) = &*self.0.lock();
        f.debug_tuple("PathQuality")
            .field(choice)
            .field(rtt)
            .finish()
    }
}

impl PathQuality {
    /// Forgets the previous route's and starts from `quality`.
    pub(super) fn attach(&self, quality: RouteQuality) {
        let mut rtt = SmoothedRtt::default();
        if let Some(sample) = quality.rtt {
            rtt.observe(sample);
        }
        *self.0.lock() = (quality.relay, rtt);
    }
}

impl P2pPathCell {
    /// The TURN relay carrying the current route, by the name the application gave its server;
    /// `None` off TURN, when the peer allocated, or when the server was given no name.
    pub fn relay(&self) -> Option<TurnRelayIdentity> {
        self.quality().0.lock().0.relay.clone()
    }

    /// How long each relay took to allocate in the race that chose the current TURN route: kept
    /// for the topology graph. Empty off TURN and when the peer allocated.
    pub fn relay_samples(&self) -> Vec<AllocationSample> {
        self.quality().0.lock().0.samples.clone()
    }

    /// The current route's smoothed round trip; `None` until one was measured, and on the server
    /// relay.
    pub fn smoothed_rtt(&self) -> Option<Duration> {
        self.quality().0.lock().1.get()
    }

    /// Folds a round-trip `sample` of the current route into its average.
    #[allow(dead_code)] // The P1 samplers (DirectProbe, QUIC stats) feed this.
    pub(crate) fn observe_rtt(&self, sample: Duration) -> Duration {
        self.quality().0.lock().1.observe(sample)
    }
}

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
}
