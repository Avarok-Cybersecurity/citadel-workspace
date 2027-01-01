//! The TURN stage, split like the direct one: [`open_bound_relayed_path`] is the path
//! (`peer::turn_p2p` opens it, `peer::quic_binding` binds it), and the campaign's
//! [`establish_relayed_p2p`] seals and delivers it.

use std::sync::Arc;

use citadel_crypt::ratchets::Ratchet;
use citadel_types::proto::{SessionSecuritySettings, UdpMode};
use citadel_wire::exports::tokio_rustls::rustls;
use citadel_wire::udp_traversal::hole_punched_socket::TargettedSocketAddr;
use citadel_wire::udp_traversal::turn_relay::{RelayChoice, TurnRelayConfig};
use netbeam::sync::network_endpoint::NetworkEndpoint;

use super::context::{tls_of, P2pLinkContext};
use super::failure::link_failure;
use super::moves::Relays;
use crate::proto::misc::dual_rwlock::DualRwLock;
use crate::proto::misc::net::GenericNetworkStream;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::peer::p2p_conn_handler::native_p2p::handle_p2p_stream;
use crate::proto::peer::p2p_outcome::{AtStage, StageError, StageFailure};
use crate::proto::peer::p2p_path::P2pRoute;
use crate::proto::peer::p2p_plan_refresh::stage_turn;
use crate::proto::peer::peer_crypt::PeerNatInfo;
use crate::proto::peer::quic_binding::QuicBinding;
use crate::proto::peer::turn_p2p::open_relayed_path;
use crate::proto::peer::turn_pace::{Dial, Pace, OPENING};
use crate::proto::remote::Ticket;
use crate::proto::session::CitadelSession;
use crate::proto::state_container::VirtualConnectionType;

/// Connects the two peers through TURN and installs the result as their direct P2P connection
/// (path [`P2pPath::Turn`](crate::proto::peer::p2p_path::P2pPath::Turn)); the UDP channel is then
/// fulfilled over it. Returns the route it attached, or the step that failed.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn establish_relayed_p2p<R: Ratchet, T: PlatformOps>(
    app: &NetworkEndpoint,
    config: TurnRelayConfig,
    session: CitadelSession<R, T>,
    session_cid: DualRwLock<Option<u64>>,
    peer_nat_info: &PeerNatInfo,
    v_conn: VirtualConnectionType,
    ticket: Ticket,
    udp_mode: UdpMode,
    session_security_settings: SessionSecuritySettings,
    tls: Arc<rustls::ClientConfig>,
    binding: QuicBinding,
    peer_protocol_version: Option<u32>,
) -> Result<P2pRoute, StageError> {
    let local_cid = session_cid
        .get()
        .ok_or_else(|| StageError::new(StageFailure::SessionGone, "session CID not loaded"))?;
    let peer_cid = v_conn.get_target_cid();
    let relayed = open_bound_relayed_path(
        app,
        &config,
        local_cid,
        peer_cid,
        peer_nat_info,
        Dial { tls, pace: OPENING },
        &binding,
        peer_protocol_version,
    )
    .await?;
    let kernel_tx = session.kernel_tx.clone();
    handle_p2p_stream(
        relayed.stream,
        session_cid,
        session,
        kernel_tx,
        relayed.from_listener,
        v_conn,
        relayed.addr,
        ticket,
        udp_mode,
        session_security_settings,
        relayed.route,
        relayed.relay,
    )
    .at(StageFailure::AttachFailed)?;
    Ok(relayed.route)
}

/// The TURN stage's QUIC connection, confirmed with the peer (`quic_binding`): a connection
/// whose ends see different certificates is refused here, before anything is attached.
/// Opens the Turn stage of `ctx`'s pair on the relays `relays` allows: the newest credentials
/// the application set for the peer (`stage_turn`), bound to the pair's session by `binding`.
pub(crate) async fn open_turn_stage<R: Ratchet, T: PlatformOps>(
    ctx: &P2pLinkContext<R, T>,
    session: CitadelSession<R, T>,
    binding: &QuicBinding,
    relays: Relays,
    pace: Pace,
) -> Result<RelayedPath, citadel_link::StageFailure> {
    use citadel_link::StageFailure as Failure;
    let config = stage_turn(&session, ctx.peer_cid, ctx.turn.as_ref())
        .map(|config| relays.apply(config))
        .ok_or(Failure::NotConfigured)?;
    let tls = tls_of(&session).ok_or(Failure::Unsupported)?;
    drop(session);
    let (app, nat) = (&ctx.app, &ctx.peer_nat_info);
    let (local, peer, version) = (ctx.local_cid, ctx.peer_cid, ctx.peer_protocol_version);
    let dial = Dial { tls, pace };
    open_bound_relayed_path(app, &config, local, peer, nat, dial, binding, version)
        .await
        .map_err(link_failure)
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn open_bound_relayed_path(
    app: &NetworkEndpoint,
    config: &TurnRelayConfig,
    local_cid: u64,
    peer_cid: u64,
    peer_nat_info: &PeerNatInfo,
    dial: Dial,
    binding: &QuicBinding,
    peer_protocol_version: Option<u32>,
) -> Result<RelayedPath, StageError> {
    let identity = &binding.identity;
    let relayed = open_relayed_path(
        app,
        config,
        local_cid,
        peer_cid,
        peer_nat_info,
        dial,
        identity,
        peer_protocol_version,
    )
    .await?;
    binding.confirm(app, &relayed.stream).await?;
    Ok(relayed)
}

/// A QUIC connection through TURN, not yet sealed.
pub(crate) struct RelayedPath {
    pub(crate) stream: GenericNetworkStream,
    pub(crate) addr: TargettedSocketAddr,
    /// Where this end's packets go first: its own relay's server, or the peer's relay. `None`
    /// through a volunteer, whose tunnel follows the network by itself.
    pub(crate) first_hop: Option<std::net::SocketAddr>,
    pub(crate) from_listener: bool,
    pub(crate) route: P2pRoute,
    /// The relay this end allocated on, by name, and what the race that chose it measured.
    pub(crate) relay: RelayChoice,
    /// Whether this end's allocation is going away (`TurnAllocation::renewal`), when it
    /// allocated one.
    pub(crate) renewal: Option<Renewal>,
    /// A route through a volunteer: its VPN carriage. `None` on TURN.
    pub(crate) volunteer: Option<super::volunteer_vpn::VolunteerCarrier>,
}

/// An allocation's renewal state as it changes: `true` once it is going away.
pub(crate) type Renewal = citadel_io::tokio::sync::watch::Receiver<bool>;
