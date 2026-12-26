//! P2P QUIC connection helpers: hole-punched and TURN-relayed paths (split from
//! `native_connect.rs`).

use super::*;
use citadel_wire::quic::QuicIdentity;

/// The kind of path a P2P QUIC connection runs over, and what tunes its transport.
#[derive(Copy, Clone, Debug)]
pub enum P2pQuicPath {
    /// Hole-punched UDP, held (and given up) by the node's direct-path policy.
    Direct(PathLiveness),
    /// Through a TURN relay.
    Relayed,
}

/// Connect to a QUIC peer using an existing endpoint, presenting `identity`.
///
/// The peer's certificate is held only to proving it holds the key; which certificate it must be
/// is confirmed over the pair's session afterwards (`peer::quic_binding`). A P2P peer has no CA,
/// and the TLS domain a key exchange carries names the server's C2S certificate, never the
/// peer's, so neither takes part.
async fn quic_p2p_connect(
    quic_endpoint: citadel_wire::exports::Endpoint,
    timeout: Option<Duration>,
    remote: SocketAddr,
    identity: &QuicIdentity,
    path: P2pQuicPath,
) -> io::Result<GenericNetworkStream> {
    log::trace!(target: "citadel", "Connecting to QUIC node {remote:?} over {path:?} path");
    let cfg = identity.client_config().map_err(generic_error)?;
    let cfg = match path {
        P2pQuicPath::Direct(liveness) => citadel_wire::quic::direct_client_config(cfg, liveness),
        P2pQuicPath::Relayed => citadel_wire::quic::relayed_client_config(cfg),
    };
    log::trace!(target: "citadel", "Using cfg={cfg:?} to connect to {remote:?}");

    let (conn, sink, stream) = citadel_io::time::timeout(
        timeout.unwrap_or(TCP_CONN_TIMEOUT),
        quic_endpoint.connect_biconn_with(remote, SELF_SIGNED_DOMAIN, Some(cfg)),
    )
    .await?
    .map_err(generic_error)?;
    Ok(GenericNetworkStream::P2P(
        sink,
        stream,
        quic_endpoint,
        Some(conn),
        remote,
    ))
}

/// Create a QUIC listener presenting `identity` from a hole-punched UDP socket (non-initiator),
/// holding the path with `liveness`.
pub fn p2p_listener_from_socket(
    socket: citadel_io::tokio::net::UdpSocket,
    liveness: PathLiveness,
    local_addr: SocketAddr,
    identity: &QuicIdentity,
) -> io::Result<(GenericNetworkListener, SocketAddr)> {
    let node =
        QuicServer::new_self_signed_direct(socket, liveness, identity).map_err(generic_error)?;
    crate::proto::misc::native_bind::create_listener(
        ServerMode::P2P(NativeP2PConfig::self_signed()),
        None,
        Some(node),
        local_addr,
    )
}

/// Connect to a peer via QUIC using a hole-punched UDP socket (initiator), presenting `identity`
/// and holding the path with `liveness`.
pub async fn p2p_connect_from_socket(
    socket: citadel_io::tokio::net::UdpSocket,
    remote_addr: SocketAddr,
    client_config: Arc<ClientConfig>,
    identity: &QuicIdentity,
    liveness: PathLiveness,
    timeout: Option<Duration>,
) -> io::Result<GenericNetworkStream> {
    let quic_endpoint =
        QuicClient::new_with_rustls_config(socket, client_config).map_err(generic_error)?;
    let path = P2pQuicPath::Direct(liveness);
    quic_p2p_connect(quic_endpoint.endpoint, timeout, remote_addr, identity, path).await
}

/// Create a QUIC listener presenting `identity` over a TURN allocation (the relay's allocating
/// peer).
pub fn p2p_listener_from_relay(
    allocation: Arc<citadel_wire::udp_traversal::turn_relay::TurnAllocation>,
    identity: &QuicIdentity,
) -> io::Result<GenericNetworkListener> {
    let relayed_addr = allocation.relayed_addr();
    let socket =
        Arc::new(citadel_wire::udp_traversal::turn_relay::TurnRelaySocket::new(allocation));
    let node = QuicServer::new_self_signed_relayed(socket, identity).map_err(generic_error)?;
    crate::proto::misc::native_bind::create_listener(
        ServerMode::P2P(NativeP2PConfig::self_signed()),
        None,
        Some(node),
        relayed_addr,
    )
    .map(|(listener, _)| listener)
}

/// Connect to the allocating peer's TURN relayed address (the relay's dialing peer).
/// The dialing peer's side of a relayed path: a plain UDP socket, or its own TURN allocation
/// when it cannot send UDP (relay-to-relay).
pub enum RelayDialerSocket {
    Udp(citadel_io::tokio::net::UdpSocket),
    OwnRelay(Arc<citadel_wire::udp_traversal::turn_relay::TurnAllocation>),
}

pub async fn p2p_connect_relayed(
    socket: RelayDialerSocket,
    relayed_addr: SocketAddr,
    client_config: Arc<ClientConfig>,
    identity: &QuicIdentity,
    timeout: Option<Duration>,
) -> io::Result<GenericNetworkStream> {
    let quic_endpoint = match socket {
        RelayDialerSocket::Udp(socket) => QuicClient::new_with_rustls_config(socket, client_config),
        RelayDialerSocket::OwnRelay(allocation) => QuicClient::new_relayed_over(
            Arc::new(citadel_wire::udp_traversal::turn_relay::TurnRelaySocket::new(allocation)),
            client_config,
        ),
    }
    .map_err(generic_error)?;
    let path = P2pQuicPath::Relayed;
    quic_p2p_connect(
        quic_endpoint.endpoint,
        timeout,
        relayed_addr,
        identity,
        path,
    )
    .await
}

/// Create a QUIC listener presenting `identity` over a tunnel through a volunteer, at the
/// tunnel's `mtu` (the pair's lower CID listens).
pub(crate) fn p2p_listener_over_tunnel(
    socket: citadel_wire::udp_traversal::peer_relay::PeerRelaySocket,
    identity: &QuicIdentity,
    mtu: u16,
) -> io::Result<GenericNetworkListener> {
    let path = citadel_wire::quic::QuicPath::PeerRelayed { mtu };
    let node = QuicServer::new_self_signed_over(Arc::new(socket), identity, path)
        .map_err(generic_error)?;
    crate::proto::misc::native_bind::create_listener(
        ServerMode::P2P(NativeP2PConfig::self_signed()),
        None,
        Some(node),
        citadel_wire::udp_traversal::peer_relay::PEER_RELAY_LOCAL_ADDR,
    )
    .map(|(listener, _)| listener)
}

/// Dial the peer's end of a tunnel through a volunteer, presenting `identity` (the pair's
/// higher CID dials).
pub(crate) async fn p2p_connect_over_tunnel(
    socket: citadel_wire::udp_traversal::peer_relay::PeerRelaySocket,
    identity: &QuicIdentity,
    mtu: u16,
    timeout: Duration,
) -> io::Result<GenericNetworkStream> {
    use citadel_wire::udp_traversal::peer_relay::PEER_RELAY_REMOTE_ADDR as REMOTE;
    let node = QuicClient::new_peer_relayed_over(Arc::new(socket), identity, mtu)
        .map_err(generic_error)?;
    let (conn, sink, stream) = citadel_io::time::timeout(
        timeout,
        node.endpoint
            .connect_biconn_with(REMOTE, SELF_SIGNED_DOMAIN, None),
    )
    .await?
    .map_err(generic_error)?;
    Ok(GenericNetworkStream::P2P(
        sink,
        stream,
        node.endpoint,
        Some(conn),
        REMOTE,
    ))
}
