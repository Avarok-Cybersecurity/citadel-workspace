//! A peer connection ended: the one place that removes it, tells the supervisor and tells the
//! session's windows.
//!
//! Two things report an end. The SDK's `PeerSignal::Disconnect` (peer_event.rs), and the
//! connection's own read stream ending (requests/peer/peer_read.rs). The second is the one
//! that cannot be lost to ordering: on PR #358's CI the SDK reported the end of a crossed
//! dial's channel before the agent had stored it, the report found nothing to remove, the
//! channel was stored dead after it, and nothing ever redialled. ILM read the peer as
//! connected-then-gone, held every message, and the page kept showing the chat online.
//!
//! The end is matched to the connection it is about (`PeerEnd`), so a late end of a replaced
//! connection never takes the live one with it, and a second report of one end is a no-op.
//!
//! The agent ends a connection itself to dial the peer anew (`redial_begins`): a call that needs a
//! datagram path, or a dial that found the entry's link gone from the SDK. The supervisor hears of
//! those too, and hears how the dial went (`Signal::Dialled`). Taken out without a word, the peer
//! stayed connected in the supervisor's eyes, and when the dial failed nobody dialled again.
//! scripts/check-peer-removals-are-reported.mjs holds every removal to that.

use super::peer_event::send_response_for_session;
use crate::kernel::reconnect::instance::{Instance, PeerEnd};
use crate::kernel::requests::peer::cleanup_reported_peer;
use crate::kernel::requests::peer::disconnect::DisconnectedConnection;
use crate::kernel::session_subscribers::SessionSubscribers;
use crate::kernel::supervisor::Signal;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{DisconnectNotification, InternalServiceResponse};
use citadel_sdk::prelude::{NetworkError, Ratchet};

/// Remove `peer_cid`'s connection from `session_cid` if `end` is about it; then the supervisor
/// hears the peer is lost (and redials it, with backoff) and the windows hear it is gone.
pub(crate) async fn peer_connection_ended<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    session_cid: u64,
    peer_cid: u64,
    end: PeerEnd,
) -> Result<(), NetworkError> {
    let Some(disconnected) =
        cleanup_reported_peer(&this.server_connection_map, session_cid, peer_cid, end)
    else {
        // A contact set aside while the SDK carried its link: this is that link's end.
        use crate::kernel::reconnect::carried;
        if let Some(ended) =
            carried::take_ended(&this.server_connection_map, session_cid, peer_cid, end)
        {
            carried::report_end(this, session_cid, peer_cid, ended).await;
        }
        // Or of one released meanwhile: nothing is left for the release to end.
        crate::kernel::reconnect::carried_release::link_ended(this, session_cid, peer_cid, end);
        return Ok(());
    };
    this.prune_cid_scoped_state_of_ended_link(session_cid, peer_cid, disconnected.peer_listed());
    peer_gone(this, session_cid, peer_cid, disconnected).await
}

/// `peer_cid`'s connection, already taken out of `session_cid`, with what the agent held about
/// the pair pruned when it was taken out: the supervisor hears the peer is lost and the windows
/// hear it is gone.
///
/// The prune is the caller's, done with the removal and before any await, so that it takes
/// nothing of the connection that comes next. The peer's request for that one can be here even
/// before the removal; the prune tells it by when it arrived (inbound_connect/waiting.rs).
pub(crate) async fn peer_gone<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    session_cid: u64,
    peer_cid: u64,
    disconnected: DisconnectedConnection<R>,
) -> Result<(), NetworkError> {
    let link = link_of(&disconnected);
    this.supervisors
        .signal(session_cid, Signal::PeerLost(peer_cid, link));
    let subscribers = disconnected.subscribers().clone();
    // The SDK already let go of the connection (or was told to), so dropping it disconnects
    // nothing more.
    drop(disconnected);
    tell_windows(this, session_cid, peer_cid, subscribers).await
}

/// `peer_cid`'s connection, already taken out of `session_cid`, for a dial the caller makes now:
/// the supervisor leaves the dialling to it and the windows hear the peer is gone. The caller
/// owes the supervisor `Signal::Dialled` when that dial ends, however it ends.
pub(crate) async fn redial_begins<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    session_cid: u64,
    peer_cid: u64,
    disconnected: &DisconnectedConnection<R>,
) -> Result<(), NetworkError> {
    let link = link_of(disconnected);
    this.supervisors
        .signal(session_cid, Signal::PeerRedialling(peer_cid, link));
    let subscribers = disconnected.subscribers().clone();
    tell_windows(this, session_cid, peer_cid, subscribers).await
}

fn link_of<R: Ratchet>(disconnected: &DisconnectedConnection<R>) -> Option<Instance> {
    match disconnected {
        DisconnectedConnection::P2P {
            peer_connection, ..
        } => peer_connection.instance,
        DisconnectedConnection::C2S { .. } => None,
    }
}

async fn tell_windows<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    session_cid: u64,
    peer_cid: u64,
    subscribers: SessionSubscribers,
) -> Result<(), NetworkError> {
    let response = InternalServiceResponse::DisconnectNotification(DisconnectNotification {
        cid: session_cid,
        peer_cid: Some(peer_cid),
        request_id: None,
        ended_locally: None,
    });
    // Re-resolved through the CID, never broadcast; see the function.
    send_response_for_session(this, response, session_cid, Some(subscribers)).await
}
