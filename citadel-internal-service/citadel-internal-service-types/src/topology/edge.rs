//! What an edge is: how it is carried, its state, what uses it, and what its operator learns.

use serde::{Deserialize, Serialize};

#[cfg(feature = "typescript")]
use ts_rs::TS;

/// An edge's attributes (DESIGN.md §2.4).
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct EdgeMetadata {
    pub transport: EdgeTransport,
    /// `Some(false)` when this device cannot tell how the hop is carried (the far side of a relay
    /// the peer allocated on): `transport` is then only a placeholder, not to be shown.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub transport_known: Option<bool>,
    pub path_kind: EdgePathKind,
    pub state: EdgeState,
    /// The traffic this hop carries now.
    pub in_use_by: Vec<UsageClass>,
    /// The peer routes this hop belongs to, so the UI can highlight one route's hops.
    pub routes: Vec<RouteHop>,
    /// Whether a Citadel session seals traffic end to end over this hop.
    pub e2e_encrypted: bool,
    pub hop_security: HopSecurity,
    pub hop_operator_learns: OperatorView,
    /// Milliseconds in the current state.
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub since_ms: u64,
    /// Why the last attempt failed, by the SDK's stage-failure name.
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub failure: Option<String>,
    /// Bytes carried, on measured edges.
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub bytes: Option<ByteCount>,
}

/// How a hop is carried.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum EdgeTransport {
    /// Direct: QUIC over a hole-punched UDP socket.
    QuicHolePunchedUdp,
    /// QUIC over a TURN allocation, by the client-to-relay transport.
    TurnUdp,
    TurnTcp,
    TurnsTls,
    WebRtcDataChannel,
    C2sTcp,
    C2sTls,
    C2sQuic,
    C2sWebSocket,
    C2sBrowserWebSocket,
    /// The server's packet relay, server to peer.
    ServerRelay,
    /// Measurement only.
    StunBindingProbe,
    WebTransport,
}

/// Which kind of path a hop belongs to.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum EdgePathKind {
    Direct,
    Turn,
    ServerRelay,
    PeerRelay,
    C2s,
    Probe,
}

/// An edge's state.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum EdgeState {
    /// Carrying traffic now.
    Active,
    /// Reachable, carrying nothing (a warm TURN allocation, the idle server relay).
    Standby,
    /// Being established or proven.
    Candidate,
    /// Carrying traffic below its class's quality floor.
    Degraded,
    /// The last attempt failed; `failure` says why.
    Failed,
}

/// A class of traffic.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum UsageClass {
    C2s,
    P2pControl,
    Msg,
    File,
    Media,
}

/// One hop of one peer route.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct RouteHop {
    pub route_id: u32,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub peer_cid: u64,
    /// 1-based position of this hop in the route.
    pub hop: u8,
    pub hops: u8,
}

/// What protects a hop.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum HopSecurity {
    CitadelC2sSession,
    CitadelP2pQuic,
    Tls,
    /// The relay forwards ciphertext of the end-to-end session.
    NoneRelaySeesCiphertext,
}

/// What the operator of a hop's far node learns, for the privacy view.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct OperatorView {
    /// Both endpoints' IP addresses (a relay; a direct peer learns this device's).
    pub endpoint_ips: bool,
    /// Never true for a Citadel hop: the payload stays end-to-end ciphertext.
    pub payload_readable: bool,
}

/// Bytes carried each way.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct ByteCount {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub tx: u64,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub rx: u64,
}
