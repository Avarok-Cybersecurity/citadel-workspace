//! What every step of one pair's establishment needs, gathered once when the pair's key
//! exchange finished and its coordination endpoint registered.

use citadel_crypt::ratchets::Ratchet;
use citadel_io::time::Instant;
use citadel_link::{ConnectionId, NatClass};
use citadel_types::proto::SessionSecuritySettings;
use citadel_wire::udp_traversal::turn_relay::TurnRelayConfig;
use netbeam::sync::network_endpoint::NetworkEndpoint;
use std::sync::Arc;

use crate::proto::misc::dual_rwlock::DualRwLock;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::peer::p2p_path::P2pPathCell;
use crate::proto::peer::peer_crypt::PeerNatInfo;
use crate::proto::peer::peer_layer::PeerConnectionType;
use crate::proto::peer::webrtc_path::proof::PeerProof;
use crate::proto::remote::Ticket;
use crate::proto::session::{CitadelSession, CitadelSessionInner};

#[cfg(all(feature = "multi-threaded", not(target_arch = "wasm32")))]
pub(crate) type WeakSession<R, T> = std::sync::Weak<CitadelSessionInner<R, T>>;
#[cfg(any(not(feature = "multi-threaded"), target_arch = "wasm32"))]
pub(crate) type WeakSession<R, T> = std::rc::Weak<CitadelSessionInner<R, T>>;

/// One pair's facts. Every field is fixed for the pair's connection (PCND: no defaults).
pub(crate) struct P2pLinkContext<R: Ratchet, T: PlatformOps> {
    pub(crate) session: WeakSession<R, T>,
    pub(crate) session_cid: DualRwLock<Option<u64>>,
    pub(crate) local_cid: u64,
    pub(crate) peer_cid: u64,
    pub(crate) peer_connection_type: PeerConnectionType,
    /// The kernel ticket of the request that made the connection.
    pub(crate) ticket: Ticket,
    pub(crate) connection: ConnectionId,
    pub(crate) security: SessionSecuritySettings,
    pub(crate) peer_nat_info: PeerNatInfo,
    pub(crate) local_nat: NatClass,
    pub(crate) peer_nat: NatClass,
    /// The endpoint both peers registered over the relay; every stage coordinates on it.
    pub(crate) app: NetworkEndpoint,
    /// The P2P ratchet the punch's packets are sealed under.
    pub(crate) endpoint_ratchet: R,
    /// What the peer can prove of a QUIC connection's certificates (`quic_binding`).
    pub(crate) quic_proof: PeerProof,
    /// The TURN config the pair's plan was made with, if any.
    pub(crate) turn: Option<TurnRelayConfig>,
    /// When both ends begin the first punch (from the key exchange).
    pub(crate) sync_time: Instant,
    /// The connection's path cell: a P2P stage running shows on it as `upgrading`.
    pub(crate) cell: P2pPathCell,
    /// The pair's volunteer link, when both ends are at `PEER_RELAY_SINCE`: its routes frame
    /// their datagrams.
    pub(crate) volunteer: Option<crate::proto::peer::volunteer::link::VolunteerLink>,
    /// The route through a volunteer held for the PeerRelay stage, if any.
    pub(crate) volunteer_route: super::volunteer_route::HeldVolunteerRoute,
}

/// The node's TLS client config, which a P2P QUIC dial presents.
pub(crate) fn tls_of<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
) -> Option<Arc<citadel_wire::exports::tokio_rustls::rustls::ClientConfig>> {
    T::client_config_to_any(&session.client_config)
        .and_then(|c| {
            c.downcast::<Arc<citadel_wire::exports::tokio_rustls::rustls::ClientConfig>>()
                .ok()
        })
        .map(|c| *c)
}
