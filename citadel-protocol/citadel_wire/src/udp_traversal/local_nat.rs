//! What a hole punch learns of the NAT this host is behind, before its first attempt.

use std::net::SocketAddr;

use crate::nat_identification::NatType;
use crate::stun_servers::StunServers;
use crate::udp_traversal::nat_cache::{NetworkKey, LOCAL_NAT};
use crate::udp_traversal::without_udp;

/// The local NAT for one hole punch. A failed identification is not fatal: the peers may still
/// reach each other at their local addresses (same LAN or host, or no reachable STUN server), so
/// the punch proceeds with an honest "unidentified" NAT carrying the real internal IP.
pub(super) async fn local_nat_type(stun_servers: StunServers) -> NatType {
    log::trace!(target: "citadel", "[driver] Identifying local NAT type...");
    let network = NetworkKey::current(&stun_servers).await;
    let identified = LOCAL_NAT
        .get_or_identify(
            network,
            without_udp::unless_silent(
                NatType::identify(&stun_servers),
                any_stun_answer(&stun_servers),
                citadel_io::error!(citadel_io::ErrorCode::FirewallNatIdentTimeout),
            ),
        )
        .await;
    let local_nat_type = NatType::identified_or_local(identified).await;
    log::trace!(target: "citadel", "[driver] local NAT type: {local_nat_type:?}");
    local_nat_type
}

/// The address a STUN server saw a socket of this host send from; `None` when none answered.
async fn any_stun_answer(stun_servers: &StunServers) -> Option<SocketAddr> {
    let socket = crate::socket_helpers::get_udp_socket("0.0.0.0:0").ok()?;
    NatType::get_reflexive_addr(&socket, stun_servers).await
}
