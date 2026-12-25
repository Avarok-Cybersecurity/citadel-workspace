//! Where a datagram pair stands among a peer connection's datagram paths, which end asks for it,
//! and what it may carry.

use crate::proto::peer::pair_role;
use citadel_types::proto::{PathClass, PathKind, PathPolicy};

/// What can carry a peer connection's unreliable channel.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PeerDatagramPath {
    /// The peers' own QUIC connection, hole-punched, on a LAN, or through a TURN allocation.
    DirectQuic,
    /// The peers' own WebRTC data channel.
    DirectWebRtc,
    /// A datagram pair on one of our relays' WebTransport edges: our own relay.
    EdgePair,
}

/// The order a peer connection's unreliable channel takes its carriers in: the one policy for
/// it, as `C2S_DATAGRAM_ORDER` is for the client-server channel. A direct path always outranks
/// the pair, which is our relay and costs us bandwidth; the pair outranks only carrying nothing.
pub const PEER_DATAGRAM_ORDER: [PeerDatagramPath; 3] = [
    PeerDatagramPath::DirectQuic,
    PeerDatagramPath::DirectWebRtc,
    PeerDatagramPath::EdgePair,
];

/// The first rung of [`PEER_DATAGRAM_ORDER`] this connection can take now; `None` when nothing
/// can carry its datagrams.
pub fn best_peer_datagram_path(
    direct_quic: bool,
    direct_webrtc: bool,
    edge_pair: bool,
) -> Option<PeerDatagramPath> {
    PEER_DATAGRAM_ORDER.into_iter().find(|path| match path {
        PeerDatagramPath::DirectQuic => direct_quic,
        PeerDatagramPath::DirectWebRtc => direct_webrtc,
        PeerDatagramPath::EdgePair => edge_pair,
    })
}

/// Whether a pair may take the channel of a connection whose direct route is `direct_route`:
/// only while it has none. A direct route carries the channel itself.
pub(crate) fn pair_may_carry(direct_route: Option<u64>) -> bool {
    best_peer_datagram_path(direct_route.is_some(), false, true) == Some(PeerDatagramPath::EdgePair)
}

/// Whether this end opens the pair with `peer`: asks first, with no relay named, and tells the
/// other end the nonce and the relay. The SDK's one rule for ties (`pair_role`): the lower CID.
/// Two ends opening at once would make two pairs that never meet.
pub fn opens_datagram_pair(local_cid: u64, peer_cid: u64) -> bool {
    pair_role::leads(local_cid, peer_cid)
}

/// Whether VPN-tagged datagrams may ride a pair (decision 8): a pair is one of our relays, as a
/// TURN relay is (docs/plans/vpn/08-relay-and-paths.md §8.3), so it carries VPN traffic exactly
/// when the policy the client was given at connect lets the Turn path carry the `Vpn` class.
pub fn pair_carries_vpn(policy: Option<&PathPolicy>) -> bool {
    cfg!(feature = "vpn")
        && policy.is_some_and(|p| {
            let turn = p.rule(PathKind::Turn);
            turn.enabled && turn.classes.contains(PathClass::Vpn)
        })
}

#[cfg(test)]
#[path = "policy_tests.rs"]
mod tests;
