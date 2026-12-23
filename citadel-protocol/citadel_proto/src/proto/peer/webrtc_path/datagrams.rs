//! A WebRTC route's datagram channel joins the connection's UDP subsystem: the route's own once it
//! is proven (`candidate`), and a live standby's once the standby has replaced a lost route
//! (`state_container::live_standby`). After the connection's first, the channel reaches the
//! application on `PeerChannel::take_restored_udp`, and a call follows it.

use citadel_crypt::ratchets::Ratchet;
use citadel_wire::udp_traversal::hole_punched_socket::TargettedSocketAddr;

use super::candidate::NO_ADDR;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::misc::udp_internal_interface::UdpSplittableTypes;
use crate::proto::remote::Ticket;
use crate::proto::session::CitadelSession;
use crate::proto::state_container::live_standby::StandbyTook;
use crate::proto::state_container::VirtualConnectionType;

/// Loads `datagrams`, carried by the route `route_id`, as the UDP channel of the connection to
/// `peer_cid`: given to it only while that route is still its current one.
pub(crate) fn load<R: Ratchet, T: PlatformOps>(
    session: CitadelSession<R, T>,
    session_cid: u64,
    peer_cid: u64,
    route_id: u64,
    datagrams: UdpSplittableTypes,
    ticket: Ticket,
) {
    let target = VirtualConnectionType::LocalGroupPeer {
        session_cid,
        peer_cid,
    };
    let addr = TargettedSocketAddr::new_invariant(NO_ADDR);
    T::spawn_udp_socket_loader(
        session,
        target,
        datagrams,
        addr,
        ticket,
        Some(route_id),
        None,
    );
}

/// Starts what a standby that took a lost route needs: its datagram channel, when it has one.
/// `true` when the standby took the loss; `false` leaves it to the caller.
pub(crate) fn after_standby<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    peer_cid: u64,
    took: StandbyTook,
) -> bool {
    let parked = match took {
        StandbyTook::Nothing => return false,
        StandbyTook::Forgotten | StandbyTook::Promoted(None) => return true,
        StandbyTook::Promoted(Some(parked)) => *parked,
    };
    if let Some(session_cid) = session.session_cid.get() {
        let route_id = parked.route_id;
        let (datagrams, ticket) = parked.into_parts();
        load(
            session.clone(),
            session_cid,
            peer_cid,
            route_id,
            datagrams,
            ticket,
        );
    }
    true
}

/// Applies the pair's decision on a direct route held for a move back: moves onto it and loads
/// its datagram channel when `commit`, else drops it. `true` when this end moved.
pub(crate) fn settle_return<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    peer_cid: u64,
    commit: bool,
) -> bool {
    let mut state = inner_mut_state!(session.state_container);
    if !commit {
        state.drop_return(peer_cid);
        return false;
    }
    let Some(parked) = state.commit_return(peer_cid) else {
        return false;
    };
    drop(state);
    if let (Some(parked), Some(session_cid)) = (parked, session.session_cid.get()) {
        let route_id = parked.route_id;
        let (datagrams, ticket) = parked.into_parts();
        load(
            session.clone(),
            session_cid,
            peer_cid,
            route_id,
            datagrams,
            ticket,
        );
    }
    true
}
