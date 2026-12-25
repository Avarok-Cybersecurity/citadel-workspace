//! What [`VolunteerNode`](super::VolunteerNode) is told and what it answers with.

use std::time::Duration;

use super::{
    AcceptedTunnel, LegState, Outbound, PeerRelayUse, ReadyTunnel, RelayNonce, RelayScope, Step,
    TunnelEnd, VolunteerEvent, VolunteerRelayConfig,
};

/// What the node knows about each peer, from its live connections.
pub trait PeerDirectory {
    /// The peer runs at or above `PEER_RELAY_SINCE`.
    fn at_gate(&self, peer: u64) -> bool;
    /// The peer runs at or above the version whose tunnels carry VPN frames on their own channel.
    fn at_vpn_tag(&self, peer: u64) -> bool;
    fn leg(&self, peer: u64) -> LegState;
    /// Bytes a datagram the direct link to `peer` carries, when there is one.
    fn leg_datagram(&self, peer: u64) -> Option<usize>;
    fn rtt(&self, peer: u64) -> Option<Duration>;
    fn in_scope(&self, peer: u64, scope: &RelayScope) -> bool;
    /// The node holds a live virtual connection to `peer`.
    fn live(&self, peer: u64) -> bool;
}

/// The node's own settings: whether it volunteers, and whether it lets volunteers carry it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NodeSettings {
    pub volunteer: VolunteerRelayConfig,
    pub use_policy: PeerRelayUse,
    /// The node's TURN config hides its address: it never takes part as an end (S4).
    pub relay_only: bool,
}

/// A tunnel the node's path explorer asks for.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct TunnelWish {
    pub target: u64,
    pub forwarder: u64,
    pub classes: crate::proto::PathClasses,
    pub est_kbps: u32,
    /// From a CSPRNG, fresh for each attempt.
    pub nonce: RelayNonce,
}

/// What one input produced.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct NodeStep {
    pub out: Vec<Outbound>,
    pub events: Vec<VolunteerEvent>,
    /// Tunnels this node accepted as the target.
    pub accepted: Vec<AcceptedTunnel>,
    /// Tunnels a volunteer reported ready for this node as the requester.
    pub ready: Vec<ReadyTunnel>,
    /// Targets whose attempt came back unavailable or timed out.
    pub failed: Vec<u64>,
    /// This node's own tunnel ends that their volunteer closed: whatever runs over them is gone.
    pub ended: Vec<TunnelEnd>,
}

impl NodeStep {
    pub(super) fn of(step: Step) -> Self {
        Self {
            out: step.out,
            events: step.events,
            ..Self::default()
        }
    }
}
