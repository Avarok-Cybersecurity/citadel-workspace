//! A volunteer route's VPN carriage at this end (docs/plans/vpn/08-relay-and-paths.md, "On a
//! volunteer's route"): the route's VPN channel when both ends and the volunteer are at
//! `VOLUNTEER_VPN_SINCE`, what the end drops of VPN traffic, and the volunteer's word, followed
//! for as long as the route is the connection's.

use std::sync::Arc;

use citadel_io::egress::{Side, Use};

use crate::constants::{protocol_version_at_least, VOLUNTEER_VPN_SINCE};
use crate::proto::misc::udp_internal_interface::{
    QuicUdpSocketConnector, UdpSplittableTypes, VolunteerDatagrams, VpnCarrierDrops, VpnChannelEnd,
};
use crate::proto::peer::p2p_path::P2pPathCell;
use crate::proto::peer::volunteer::hubs::plane::OpenedEnd;
use crate::proto::peer::volunteer::hubs::VolunteerHub;

pub(crate) struct VolunteerCarrier {
    channel: Option<VpnChannelEnd>,
    drops: Arc<VpnCarrierDrops>,
    hub: Arc<VolunteerHub>,
    forwarder: u64,
}

/// Whether a route through `forwarder` gets a VPN channel: this build has the `vpn` feature, and
/// the peer, on `peer_version`, and the volunteer are at `VOLUNTEER_VPN_SINCE`, as this end is.
/// Without one the route carries no VPN.
pub(crate) fn has_vpn_channel(
    peer_version: Option<u32>,
    hub: &VolunteerHub,
    forwarder: u64,
) -> bool {
    use citadel_types::proto::volunteer::PeerDirectory;
    cfg!(feature = "vpn")
        && protocol_version_at_least(peer_version, VOLUNTEER_VPN_SINCE)
        && hub.peers.at_vpn_tag(forwarder)
}

/// Whether this end's link to `forwarder` runs past the program's own tunnel. One inside it would
/// carry the tunnel's packets back into the tunnel, so a route through it gets no VPN channel.
pub(crate) fn outside_own_tunnel(local_cid: u64, forwarder: u64) -> bool {
    let link = Use::Peer {
        session_cid: local_cid,
        peer_cid: forwarder,
    };
    citadel_io::egress::side_of(link) == Side::Outside
}

impl VolunteerCarrier {
    /// The VPN carriage of the route over `end`, the tunnel end this node took from `forwarder`.
    pub(crate) fn of(end: &mut OpenedEnd, hub: Arc<VolunteerHub>, forwarder: u64) -> Self {
        Self {
            channel: end.vpn.take(),
            drops: end.drops.clone(),
            hub,
            forwarder,
        }
    }

    pub(crate) fn has_channel(&self) -> bool {
        self.channel.is_some()
    }

    /// The route's datagram socket over `quic`, its inner connection's; the volunteer's word is
    /// followed on `cell` from now until another route attaches.
    pub(crate) fn attach(
        self,
        quic: QuicUdpSocketConnector,
        cell: &P2pPathCell,
    ) -> UdpSplittableTypes {
        let follow =
            cell.clone()
                .follow_volunteer(self.hub, self.forwarder, self.channel.is_some());
        spawn!(follow);
        UdpSplittableTypes::Volunteer(VolunteerDatagrams::new(quic, self.channel, self.drops))
    }
}

#[cfg(all(test, unix))]
#[path = "volunteer_vpn_tests.rs"]
mod tests;
