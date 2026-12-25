//! Handing a proven pair seat to a peer connection as its unreliable channel (native).
//!
//! The pair carries the channel only while no direct route does (`policy::pair_may_carry`); a
//! direct route that comes later loads its own channel, which the application takes instead. A
//! channel on the pair refuses VPN-tagged datagrams unless the server's policy lets our relay
//! carry them (`policy::pair_carries_vpn`).

use super::policy::{pair_carries_vpn, pair_may_carry};
use crate::error::NetworkError;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::misc::udp_internal_interface::{
    DatagramCitadelSocket, PairDatagrams, UdpSplittableTypes,
};
use crate::proto::misc::udp_session_loader::{self, PeerLoad};
use crate::proto::remote::Ticket;
use crate::proto::session_manager::CitadelSessionManager;
use crate::proto::state_container::VirtualConnectionType;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::{error, ErrorCode};
use citadel_types::proto::PathPolicy;

/// Carries the unreliable channel of `session_cid`'s connection to `peer_cid` on `seat`, a pair
/// seat already proven (`misc::pair_seat::open_pair_seat`). `server_policy` is the path policy
/// the client was given at connect: it alone decides whether VPN traffic may ride the pair.
/// Answered with an error when a direct route carries the connection, or there is none.
pub struct AttachDatagramPair {
    pub session_cid: u64,
    pub peer_cid: u64,
    pub seat: PairDatagrams,
    pub server_policy: Option<PathPolicy>,
}

impl<R: Ratchet, T: PlatformOps> CitadelSessionManager<R, T> {
    /// [`AttachDatagramPair`]; the channel is stamped with `ticket`.
    pub fn attach_datagram_pair(
        &self,
        request: AttachDatagramPair,
        ticket: Ticket,
    ) -> Result<(), NetworkError> {
        let AttachDatagramPair {
            session_cid,
            peer_cid,
            seat,
            server_policy,
        } = request;
        let session = inner!(self)
            .sessions
            .sole(session_cid)
            .map(|(_, s)| s.clone());
        let session = session
            .ok_or_else(|| error!(ErrorCode::SessionManagerNotActiveSession, session_cid))?;
        let direct_route = {
            let state = inner_state!(session.state_container);
            let Some(vconn) = state.active_virtual_connections.get(&peer_cid) else {
                return Err(error!(ErrorCode::DatagramPairOutranked, peer_cid));
            };
            vconn
                .endpoint_container
                .as_ref()
                .and_then(|endpoint| endpoint.direct_p2p_remote.as_ref())
                .map(|remote| remote.route_id)
        };
        if !pair_may_carry(direct_route) {
            return Err(error!(ErrorCode::DatagramPairOutranked, peer_cid));
        }
        let load = PeerLoad::Pair {
            carries_vpn: pair_carries_vpn(server_policy.as_ref()),
        };
        let target = VirtualConnectionType::LocalGroupPeer {
            session_cid,
            peer_cid,
        };
        let addr = seat.peer_addr();
        udp_session_loader::spawn(
            session,
            target,
            UdpSplittableTypes::Pair(seat),
            addr,
            ticket,
            Some(load),
            None,
        );
        Ok(())
    }
}
