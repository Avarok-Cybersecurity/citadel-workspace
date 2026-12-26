//! What the volunteer's tunnel table speaks in: tunnel ends, forwarding answers and the record
//! of a closed tunnel.

use std::time::Duration;

/// A tunnel's number in the volunteer's table, for its own events.
pub type TunnelId = u64;

/// One leg's end of a tunnel: the peer and the tunnel id framed on that peer's connection.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub struct TunnelEnd {
    pub peer: u64,
    pub tid: u32,
}

/// Why a tunnel was closed.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub enum TunnelCloseReason {
    EndpointClosed,
    Idle,
    VolunteerStopped,
    CapLowered,
    LegLost,
    ProtocolError,
    /// Reserved for an offer the target declined or never answered.
    NotAccepted,
}

/// Where a forwarded datagram goes.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum Forward {
    To(TunnelEnd),
    /// No tunnel has this end.
    Unknown,
    /// Over the tunnel's or the volunteer's bandwidth cap: dropped, never queued.
    OverCap,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum TunnelOpenError {
    AtTunnelCap,
    /// One of the two peers already holds as many tunnels as the volunteer gives any one peer.
    AtPeerTunnelCap,
    SamePeer,
}

/// A closed tunnel, for the volunteer's `TunnelClosed` event.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ClosedTunnel {
    pub id: TunnelId,
    pub between: [u64; 2],
    pub reason: TunnelCloseReason,
    pub bytes_a_to_c: u64,
    pub bytes_c_to_a: u64,
    pub duration: Duration,
}
