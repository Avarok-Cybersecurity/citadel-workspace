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

/// Loads `datagrams` as the UDP channel of the connection to `peer_cid`.
pub(crate) fn load<R: Ratchet, T: PlatformOps>(
    session: CitadelSession<R, T>,
    session_cid: u64,
    peer_cid: u64,
    datagrams: UdpSplittableTypes,
    ticket: Ticket,
) {
    let target = VirtualConnectionType::LocalGroupPeer {
        session_cid,
        peer_cid,
    };
    let addr = TargettedSocketAddr::new_invariant(NO_ADDR);
    T::spawn_udp_socket_loader(session, target, datagrams, addr, ticket, None);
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
    // NEGATIVE CONTROL: the promoted standby's datagram channel is dropped, not loaded.
    if std::hint::black_box(false) {
        let session_cid = session.session_cid.get().unwrap_or_default();
        let (datagrams, ticket) = parked.into_parts();
        load(session.clone(), session_cid, peer_cid, datagrams, ticket);
    }
    true
}
