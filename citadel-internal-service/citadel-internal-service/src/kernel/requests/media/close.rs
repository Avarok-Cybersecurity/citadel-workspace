//! MediaClose, and the return of a closed session's receive half to the peer's UDP state.
//! Split from mod.rs piecewise for its length.

use super::owned_elsewhere;
use super::ownership::close_authorised;
use crate::kernel::media::{OfConnection, PeerMediaSession, UdpState};
use crate::kernel::requests::HandledRequestResult;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, MediaSessionClosed,
};
use citadel_sdk::logging::info;
use citadel_sdk::prelude::{PeerChannelRecvHalf, Ratchet};
use uuid::Uuid;

pub async fn handle_close<T: IOInterface, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Option<HandledRequestResult> {
    let InternalServiceRequest::MediaClose {
        request_id,
        cid,
        peer_cid,
    } = request
    else {
        unreachable!("Should never happen if programmed properly")
    };

    enum Close<R: Ratchet> {
        /// Nothing here belongs to this connection, so nothing may be disturbed.
        NotYours,
        Took(Option<Box<PeerMediaSession<R>>>),
    }

    let outcome = {
        let mut map = this.server_connection_map.write();
        match map
            .get_mut(&cid)
            .and_then(|conn| conn.peers.get_mut(&peer_cid))
        {
            None => Close::Took(None),
            Some(peer) => {
                let authorised = close_authorised(
                    peer.media.as_ref().map(|session| session.owner()),
                    peer.media_pending_owner,
                    uuid,
                );

                if authorised {
                    // Bumped even when no session exists yet: an open may be
                    // mid-await, and without this it would install a session
                    // into a call the client just ended (a zombie pump
                    // streaming frames forever). The open compares generations
                    // before committing.
                    peer.media_generation += 1;
                    peer.media_pending_owner = None;
                    peer.media_hold = None;
                    Close::Took(peer.media.take())
                } else {
                    Close::NotYours
                }
            }
        }
    };

    let Close::Took(session) = outcome else {
        return Some(HandledRequestResult {
            response: owned_elsewhere(cid, peer_cid, request_id),
            uuid,
        });
    };

    let binding = session.as_ref().map(|session| session.binding());
    if let Some(session) = session {
        // The peer connection itself stays up — ending a call must not end the
        // conversation. The recovered receive half is re-parked so the NEXT
        // call on this connection can open (the SDK offers the channel once).
        let connection = session.binding().connection;
        let recovered = session.close().await;
        park_recovered_receive_half(this, cid, peer_cid, recovered, connection);
    }

    info!(target: "citadel", "[Media] session closed cid={cid} peer_cid={peer_cid}");
    Some(HandledRequestResult {
        response: InternalServiceResponse::MediaSessionClosed(MediaSessionClosed {
            cid,
            peer_cid,
            reason: None,
            binding: binding.map(|binding| binding.wire()),
            request_id: Some(request_id),
        }),
        uuid,
    })
}

/// Re-parks the receive half recovered from a closed session next to the send
/// half retained in `UdpState::Lent`, restoring `Idle` for the next call. `connection` is
/// the closed session's: the parked halves stay named by it.
pub fn park_recovered_receive_half<T: IOInterface, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    peer_cid: u64,
    recovered: Option<PeerChannelRecvHalf<R>>,
    connection: OfConnection,
) {
    let mut map = this.server_connection_map.write();
    // Peer gone: dropping the half tears down a UDP path nobody can use anyway.
    let Some(peer) = map
        .get_mut(&cid)
        .and_then(|conn| conn.peers.get_mut(&peer_cid))
    else {
        return;
    };
    if matches!(peer.udp, UdpState::Lent { .. }) {
        let UdpState::Lent { tx, spare } = std::mem::replace(&mut peer.udp, UdpState::Unavailable)
        else {
            unreachable!("matched Lent above, under the same lock")
        };
        peer.udp = match recovered {
            // The halves come back first. An offer kept beside the call waits beside them,
            // and takes over at the next open only if they have ended meanwhile
            // (UdpState::without_unusable_halves).
            Some(rx) => UdpState::Idle {
                tx,
                rx,
                connection,
                spare,
            },
            // The pump saw the UDP stream end: the kept offers, or no path left to lend.
            None => UdpState::after_channel_ended(spare),
        };
    }
    // Any other state means a fresh handshake replaced the transport while the
    // session was closing; the recovered half belongs to the old path and is
    // correctly dropped here.
}
