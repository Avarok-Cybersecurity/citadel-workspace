//! PlatformOps trait — SSOT for platform-specific capabilities.
//!
//! Extends [`ProtocolIO`] (transport abstraction) with platform-specific
//! operations: NAT traversal, file I/O, UDP session management, for
//! [`NativeIO`](super::native_io::NativeIO) and [`WasmIO`](super::wasm_io::WasmIO).

use citadel_io::time::SystemTime;
use std::future::Future;
use std::io;
use std::net::SocketAddr;
use std::path::Path;

use citadel_crypt::ratchets::Ratchet;
use citadel_io::ProtocolIO;
use citadel_types::crypto::SecurityLevel;
use citadel_types::proto::{SessionSecuritySettings, UdpMode, VirtualObjectMetadata};
use citadel_wire::exports::Connection;
#[cfg(target_family = "wasm")]
use citadel_wire::hypernode_type::NodeType;
use citadel_wire::nat_identification::NatType;
use citadel_wire::udp_traversal::hole_punched_socket::TargettedSocketAddr;
use netbeam::sync::network_endpoint::NetworkEndpoint;
use netbeam::sync::RelativeNodeType;

use crate::error::NetworkError;
use crate::macros::ContextRequirements;
use crate::proto::misc::udp_internal_interface::UdpSplittableTypes;
use crate::proto::peer::hole_punch_compat_sink_stream::ReliableOrderedCompatStream;
use crate::proto::peer::peer_crypt::PeerNatInfo;
use crate::proto::peer::peer_layer::PeerConnectionType;
use crate::proto::remote::Ticket;
use crate::proto::session::CitadelSession;
use crate::proto::state_container::VirtualTargetType;
use citadel_io::{error, ErrorCode};

/// Platform-portable file metadata returned by [`PlatformOps::open_and_validate_for_transfer`].
///
/// Wraps only the fields the protocol actually needs, avoiding `std::fs::Metadata`
/// which cannot be constructed on WASM.
pub struct TransferMetadata {
    pub len: u64,
    pub created: Option<SystemTime>,
}

#[cfg(not(target_family = "wasm"))]
impl From<std::fs::Metadata> for TransferMetadata {
    fn from(m: std::fs::Metadata) -> Self {
        Self {
            len: m.len(),
            created: m.created().ok(),
        }
    }
}

/// Platform-specific capabilities extending the transport abstraction.
///
/// [`ProtocolIO`] defines *how* bytes move on the wire.
/// `PlatformOps` defines *what the platform can do*: NAT traversal, file I/O,
/// UDP session management, P2P hole punching.
///
/// Each platform (`NativeIO`, `WasmIO`) provides its own implementation.
/// Business logic uses `T: PlatformOps` and calls `T::method()` directly —
/// no cfg gates, no dispatch modules.
#[allow(private_interfaces)]
pub trait PlatformOps: ProtocolIO<Stream: super::citadel_stream::CitadelStream> {
    // ── NAT identification ──

    /// Identify local NAT type via STUN servers.
    /// Default: returns `NatType::offline()` (appropriate for WASM).
    fn identify_nat_type(
        stun_servers: citadel_wire::stun_servers::StunServers,
    ) -> impl Future<Output = io::Result<NatType>> + ContextRequirements {
        async move {
            let _ = stun_servers;
            Ok(NatType::offline())
        }
    }

    /// Tracks a client connection's transport with `rebinder` if it can move to a new local
    /// address (a QUIC client endpoint). Every platform says what it does: no default.
    fn track_client_transport(
        stream: &Self::Stream,
        rebinder: &crate::proto::misc::local_rebind::LocalRebinder,
    );

    /// The datagrams of the WebTransport session `stream` runs on, sharing that session; `None`
    /// for any other stream, or a session that takes no datagrams. Every platform says.
    fn session_datagrams(
        stream: &Self::Stream,
    ) -> Option<super::udp_internal_interface::SessionDatagrams>;

    /// Resolves once this device's network changed so that a client's `stream`, for `what`, can no
    /// longer be trusted to carry anything; never for a transport that follows the change by itself
    /// ([`Self::track_client_transport`]), nor for a server, which dialled for nobody (`None`). Every platform says what it does: no default.
    fn left_behind(
        stream: &Self::Stream,
        rebinder: &crate::proto::misc::local_rebind::LocalRebinder,
        what: Option<citadel_io::egress_use::Use>,
    ) -> crate::proto::misc::local_rebind::LeftBehind;

    /// Create a UDP channel from an existing QUIC connection.
    /// Default: returns `None` (QUIC not available).
    fn quic_udp_channel(conn: Connection, local_addr: SocketAddr) -> Option<UdpSplittableTypes> {
        let _ = (conn, local_addr);
        None
    }

    // ── Hole punching ──

    /// The endpoint a session's C2S punches coordinate over, speaking `wire` (see
    /// `coordination::COORDINATION_WIRE`), or `None` where there is no hole punching (the default).
    fn c2s_punch_endpoint<R: Ratchet>(
        stream: ReliableOrderedCompatStream<R>,
        node_type: RelativeNodeType,
        wire: netbeam::sync::wire::WireRevision,
    ) -> impl Future<Output = Option<NetworkEndpoint>> + ContextRequirements {
        async move {
            let _ = (stream, node_type, wire);
            None
        }
    }

    /// Punches for the session over `endpoint`, its datagrams sealed by `ratchet`.
    fn c2s_hole_punch<R: Ratchet>(
        endpoint: NetworkEndpoint,
        ratchet: R,
        security_level: SecurityLevel,
        target_cid: u64,
        stun_servers: citadel_wire::stun_servers::StunServers,
        ipv6_head_start: std::time::Duration,
    ) -> impl Future<Output = Option<UdpSplittableTypes>> + ContextRequirements {
        async move {
            let _ = (
                endpoint,
                ratchet,
                security_level,
                target_cid,
                stun_servers,
                ipv6_head_start,
            );
            None
        }
    }

    /// One attempt to move an established peer connection off the server relay: hole punch,
    /// then TURN when the plan allows, attaching the resulting route to the virtual connection.
    /// Resolves to a report of every stage it ran and the route it attached, if any. The
    /// application already holds the channel
    /// (it works over the relay from the start); this runs in the background, inside the
    /// connection's campaign (`p2p_campaign`), which cancels it by dropping the future.
    /// `app` is the endpoint both peers registered over the relay, used to coordinate the punch.
    /// `transport` is what the pair agreed to open the path on; `carried_as` whether the route
    /// becomes the connection's or its warm standby (WebRTC only).
    #[allow(clippy::too_many_arguments)]
    fn p2p_hole_punch<R: Ratchet>(
        session: CitadelSession<R, Self>,
        peer_connection_type: PeerConnectionType,
        ticket: Ticket,
        peer_nat_info: PeerNatInfo,
        app: NetworkEndpoint,
        endpoint_ratchet: R,
        peer_cid: u64,
        sync_instant: citadel_io::time::Instant,
        node_type: RelativeNodeType,
        udp_mode: UdpMode,
        session_security_settings: SessionSecuritySettings,
        plan: crate::proto::peer::p2p_plan::P2pPlan,
        transport: crate::proto::peer::webrtc_path::transports::PathTransport,
        carried_as: crate::proto::peer::webrtc_path::CarriedAs,
    ) -> impl Future<Output = crate::proto::peer::p2p_outcome::AttemptReport> + ContextRequirements;

    // ── File I/O ──

    /// Open a file and validate it for transfer.
    /// Default: an error.
    fn open_and_validate_for_transfer(
        source_path: &Path,
        expected_metadata: Option<&VirtualObjectMetadata>,
    ) -> Result<TransferMetadata, NetworkError> {
        let _ = (source_path, expected_metadata);
        Err(error!(ErrorCode::FileTransferPlatformUnsupported))
    }

    // ── C2S transport liveness ──

    /// The WebSocket pinger of a C2S stream carried by a WebSocket (see `misc::ws_ping`), taken
    /// before the stream is split. Default: `None`, a transport with no ping of its own.
    fn ws_pinger(stream: &Self::Stream) -> Option<super::ws_ping::WsPinger> {
        let _ = stream;
        None
    }

    /// One stream of a WebTransport session at `path`, as a C2S path (a migrate's), its
    /// certificate checked as `path.trust` says (under `verification` when that is the WebPKI).
    /// Default: refused, a platform that dials no WebTransport this way.
    fn dial_webtransport(
        _config: &Self::ClientConfig,
        path: crate::proto::session_migrate::WebTransportPath,
        _verification: citadel_io::CertVerification,
    ) -> impl Future<Output = io::Result<Self::Stream>> + ContextRequirements {
        let refused = format!(
            "this platform dials no WebTransport path ({})",
            path.endpoint
        );
        async move { Err(io::Error::new(io::ErrorKind::Unsupported, refused)) }
    }

    /// Spawn the UDP socket loader for a session.
    /// Native: an async task for the full UDP subsystem. Default: nothing.
    fn spawn_udp_socket_loader<R: Ratchet>(
        session: CitadelSession<R, Self>,
        v_target: VirtualTargetType,
        udp_conn: UdpSplittableTypes,
        addr: TargettedSocketAddr,
        ticket: Ticket,
        route_id: Option<u64>,
        tcp_conn_awaiter: Option<citadel_io::tokio::sync::oneshot::Receiver<()>>,
    ) {
        let _ = (
            session,
            v_target,
            udp_conn,
            addr,
            ticket,
            route_id,
            tcp_conn_awaiter,
        );
    }

    // ── Serverless transport (WASM only) ──

    /// Create the listener/client-config/node-type tuple for serverless mode.
    ///
    /// The pre-established stream goes into a listener (server role) or a client config with a
    /// pre-built stream (client role).
    #[cfg(target_family = "wasm")]
    fn setup_serverless_transport(
        stream: super::wasm_stream::WasmStream,
        is_server_role: bool,
        existing_client_config: Option<Self::ClientConfig>,
    ) -> (Option<Self::Listener>, Option<Self::ClientConfig>, NodeType);
}

/// The platform's default transport: `NativeIO`, on native targets.
#[cfg(not(target_family = "wasm"))]
pub type DefaultTransport = super::native_io::NativeIO;
/// `WasmIO`, on WASM.
#[cfg(target_family = "wasm")]
pub type DefaultTransport = super::wasm_io::WasmIO;
