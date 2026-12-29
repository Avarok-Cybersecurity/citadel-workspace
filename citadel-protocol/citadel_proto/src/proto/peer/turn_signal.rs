//! The TURN stage's signalling (`turn_p2p`), and whose relay each allocation is on
//! (docs/plans/vpn/08-relay-and-paths.md §8.3).
//!
//! An end that allocates a relay says which side of the third-party line it is on
//! ([`RelayClass`]) when it offers it: the allocator in its offer, a dialer relaying through its
//! own allocation when it says where that is. Only to a peer at [`RELAY_CLASS_SINCE`]: an older
//! one could not decode the saying forms, so it is sent the forms it knows and its allocations
//! count as nobody's ([`RelayClass::of_route`] reads silence as not ours). Received from anyone.

use std::io;
use std::net::{IpAddr, SocketAddr};

use citadel_types::proto::RelayClass;
use netbeam::reliable_conn::{ReliableOrderedStreamToTarget, ReliableOrderedStreamToTargetExt};
use serde::{Deserialize, Serialize};

use crate::constants::{protocol_version_at_least, RELAY_CLASS_SINCE};
use crate::proto::peer::p2p_conn_handler::generic_error;

/// One step of the stage, as both ends read it. `relay`: the class the allocating end said.
#[derive(Debug, PartialEq, Eq)]
pub(super) enum RelaySignal {
    Offer {
        relayed: SocketAddr,
        nonce: [u8; 16],
        relay: Option<RelayClass>,
    },
    Unavailable(String),
    DialerReady {
        candidates: Vec<IpAddr>,
    },
    PermissionsReady,
    ProbeAcked,
    ListenerReady,
    /// The dialer relays through its own allocation at `relayed` (relay-to-relay).
    DialerRelayed {
        relayed: SocketAddr,
        relay: Option<RelayClass>,
    },
}

/// The bytes on the wire. The first seven variants are the forms every end reads, in the order
/// that fixes their tags; the saying forms follow, so an older end's tags never move.
#[derive(Serialize, Deserialize, Debug, PartialEq, Eq)]
enum Wire {
    Offer {
        relayed: SocketAddr,
        nonce: [u8; 16],
    },
    Unavailable(String),
    DialerReady {
        candidates: Vec<IpAddr>,
    },
    PermissionsReady,
    ProbeAcked,
    ListenerReady,
    DialerRelayed {
        relayed: SocketAddr,
    },
    OfferSaying {
        relayed: SocketAddr,
        nonce: [u8; 16],
        relay: RelayClass,
    },
    DialerRelayedSaying {
        relayed: SocketAddr,
        relay: RelayClass,
    },
}

impl Wire {
    /// `signal` as a peer that reads the saying forms (`says`) or not is sent it.
    fn of(signal: RelaySignal, says: bool) -> Self {
        use RelaySignal as S;
        match signal {
            S::Offer {
                relayed,
                nonce,
                relay: Some(relay),
            } if says => Wire::OfferSaying {
                relayed,
                nonce,
                relay,
            },
            S::Offer { relayed, nonce, .. } => Wire::Offer { relayed, nonce },
            S::DialerRelayed {
                relayed,
                relay: Some(relay),
            } if says => Wire::DialerRelayedSaying { relayed, relay },
            S::DialerRelayed { relayed, .. } => Wire::DialerRelayed { relayed },
            S::Unavailable(why) => Wire::Unavailable(why),
            S::DialerReady { candidates } => Wire::DialerReady { candidates },
            S::PermissionsReady => Wire::PermissionsReady,
            S::ProbeAcked => Wire::ProbeAcked,
            S::ListenerReady => Wire::ListenerReady,
        }
    }

    fn signal(self) -> RelaySignal {
        use RelaySignal as S;
        match self {
            Wire::Offer { relayed, nonce } => S::Offer {
                relayed,
                nonce,
                relay: None,
            },
            Wire::OfferSaying {
                relayed,
                nonce,
                relay,
            } => S::Offer {
                relayed,
                nonce,
                relay: Some(relay),
            },
            Wire::DialerRelayed { relayed } => S::DialerRelayed {
                relayed,
                relay: None,
            },
            Wire::DialerRelayedSaying { relayed, relay } => S::DialerRelayed {
                relayed,
                relay: Some(relay),
            },
            Wire::Unavailable(why) => S::Unavailable(why),
            Wire::DialerReady { candidates } => S::DialerReady { candidates },
            Wire::PermissionsReady => S::PermissionsReady,
            Wire::ProbeAcked => S::ProbeAcked,
            Wire::ListenerReady => S::ListenerReady,
        }
    }
}

/// The stage's stream, and whether the peer reads the saying forms.
pub(super) struct Signals<'a, S> {
    pub(super) stream: &'a S,
    says: bool,
}

impl<'a, S: ReliableOrderedStreamToTarget> Signals<'a, S> {
    /// The signalling with a peer on `peer_protocol_version`.
    pub(super) fn new(stream: &'a S, peer_protocol_version: Option<u32>) -> Self {
        Self {
            stream,
            says: protocol_version_at_least(peer_protocol_version, RELAY_CLASS_SINCE),
        }
    }

    pub(super) async fn send(&self, signal: RelaySignal) -> io::Result<()> {
        self.stream
            .send_serialized(Wire::of(signal, self.says))
            .await
    }

    pub(super) async fn recv(&self) -> io::Result<RelaySignal> {
        self.stream
            .recv_serialized::<Wire>()
            .await
            .map(Wire::signal)
            .map_err(generic_error)
    }

    pub(super) async fn expect_permissions(&self) -> io::Result<()> {
        match self.recv().await? {
            RelaySignal::PermissionsReady => Ok(()),
            other => Err(unexpected("PermissionsReady", other)),
        }
    }
}

pub(super) fn unexpected(want: &str, got: RelaySignal) -> io::Error {
    generic_error(format!("expected {want}, got {got:?}"))
}

#[cfg(test)]
#[path = "turn_signal_tests.rs"]
mod tests;
