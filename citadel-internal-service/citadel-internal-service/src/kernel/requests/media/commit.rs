//! Commit phase of MediaOpen: the code that runs after an unavoidable await
//! (waiting for the UDP channel, or shutting down a stale session) and must
//! therefore re-validate the peer's `media_generation` before installing
//! anything. Split from `open.rs` piecewise to respect the file-size limit.

use super::{failed, opened, park_recovered_receive_half};
use crate::kernel::media::Halves;
use crate::kernel::media::{
    epoch_of, MediaLaneTx, MediaOutbound, PeerMediaSession, UdpState, UDP_WAIT,
};
use crate::kernel::{CitadelWorkspaceService, PeerConnection};
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::InternalServiceResponse;
use citadel_io::time::error::Elapsed;
use citadel_sdk::prelude::{OutboundUdpSender, PathHold, PeerChannelRecvHalf, Ratchet, UdpChannel};
use tokio::sync::mpsc::UnboundedSender;
use tokio::sync::oneshot::Receiver as OneshotReceiver;
use uuid::Uuid;

pub(super) type ClientSender = UnboundedSender<InternalServiceResponse>;
/// The first live channel's halves, `None` when every offer was withdrawn or ended, or the
/// wait's timeout (media/live_offer.rs).
pub(super) type ChannelOutcome<R> = Result<Option<Halves<R>>, Elapsed>;
/// The offers a call did not take, kept beside it (`UdpState::Lent`).
pub(super) type Spare<R> = Vec<OneshotReceiver<UdpChannel<R>>>;

/// Commits a session from halves already in hand. Runs under the map lock —
/// spawning the pump and building the packetizer are both synchronous.
#[allow(clippy::too_many_arguments)]
pub(super) fn start_session<R: Ratchet>(
    peer: &mut PeerConnection<R>,
    tx: OutboundUdpSender,
    rx: PeerChannelRecvHalf<R>,
    cid: u64,
    peer_cid: u64,
    owner: Uuid,
    request_id: Uuid,
    to_client: ClientSender,
    media_lane: MediaLaneTx,
    hold: Option<PathHold>,
    spare: Spare<R>,
) -> InternalServiceResponse {
    match MediaOutbound::new(tx.clone(), epoch_of(peer.media_generation)) {
        Ok(outbound) => {
            let session =
                PeerMediaSession::start(outbound, rx, cid, peer_cid, owner, to_client, media_lane);
            peer.udp = UdpState::Lent { tx, spare };
            peer.media = Some(Box::new(session));
            peer.media_hold = hold;
            opened(cid, peer_cid, request_id)
        }
        // Config rejection must not strand the connection's only UDP channel:
        // park the halves so the failure is retryable.
        Err(e) => {
            peer.udp = UdpState::Idle { tx, rx };
            failed(cid, peer_cid, request_id, e.to_string())
        }
    }
}

/// The answer for a link found with no UDP channel: re-dialled, once per call (redial.rs).
fn no_channel<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    peer_cid: u64,
    transfer: bool,
    request_id: Uuid,
) -> InternalServiceResponse {
    let (reason, refusal) = super::redial::no_channel(this, cid, peer_cid, transfer);
    super::refused(cid, peer_cid, request_id, reason.to_string(), refusal)
}

/// A hold on the peer's route for the call about to start (see `PeerConnection::media_hold`).
pub(super) fn hold_route<T: IOInterface, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    peer_cid: u64,
) -> Option<PathHold> {
    this.supervisors
        .path_control(cid, peer_cid)
        .map(|control| control.hold())
}

#[allow(clippy::too_many_arguments)]
pub(super) fn finish_first_open<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    peer_cid: u64,
    uuid: Uuid,
    request_id: Uuid,
    to_client: ClientSender,
    media_lane: MediaLaneTx,
    rxs: Vec<OneshotReceiver<UdpChannel<R>>>,
    outcome: ChannelOutcome<R>,
    generation: u64,
) -> InternalServiceResponse {
    let mut map = this.server_connection_map.write();
    let transfer = super::redial::transfer_moving(map.get(&cid), peer_cid);
    let Some(peer) = map
        .get_mut(&cid)
        .and_then(|conn| conn.peers.get_mut(&peer_cid))
    else {
        // Whatever arrived is dropped along with the peer, which is the correct
        // teardown for a connection that no longer exists.
        return failed(
            cid,
            peer_cid,
            request_id,
            "peer disconnected while the media session was opening".to_string(),
        );
    };

    // The await is over either way, so the claim is released here rather than on
    // the success path alone: leaving it set after a failed open would let the
    // dead connection keep authority over the next open's cancellation.
    if peer.media_pending_owner == Some(uuid) {
        peer.media_pending_owner = None;
    }

    // Ours only if no close bumped the generation AND no re-handshake replaced
    // the transport out from under our `Opening` marker.
    if peer.media_generation != generation || !matches!(peer.udp, UdpState::Opening { .. }) {
        if matches!(peer.udp, UdpState::Opening { .. }) {
            // A close raced this open. The client believes the call is over, so
            // no session may be installed — but the channel must be preserved
            // for the NEXT call, whichever way the wait ended.
            peer.udp = match outcome {
                Ok(Some((tx, rx))) => UdpState::Idle { tx, rx },
                Ok(None) => UdpState::Unavailable,
                Err(_) => UdpState::Pending(rxs),
            };
        }
        return failed(
            cid,
            peer_cid,
            request_id,
            "the media session was closed while it was opening".to_string(),
        );
    }

    match outcome {
        // The offers not taken stay beside the call (`rxs`): one of them may be the live
        // connection's, and dropping it would tear its path down when it delivers.
        Ok(Some((tx, rx))) => start_session(
            peer,
            tx,
            rx,
            cid,
            peer_cid,
            uuid,
            request_id,
            to_client,
            media_lane,
            hold_route(this, cid, peer_cid),
            rxs,
        ),
        // Every offer withdrawn: no channel, as on a link that never had one (redial.rs).
        Ok(None) => {
            peer.udp = UdpState::Unavailable;
            no_channel(this, cid, peer_cid, transfer, request_id)
        }
        Err(_) => {
            // The receiver survives the timeout (awaited via &mut), so this is
            // retryable: the channel may simply still be negotiating.
            peer.udp = UdpState::Pending(rxs);
            failed(
                cid,
                peer_cid,
                request_id,
                format!(
                    "no UDP channel for peer {peer_cid} within {UDP_WAIT:?}; it may still be \
                     negotiating (retry shortly), or the peer connection was established with \
                     UdpMode disabled"
                ),
            )
        }
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) fn rebuild_after_stale<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    peer_cid: u64,
    uuid: Uuid,
    request_id: Uuid,
    to_client: ClientSender,
    media_lane: MediaLaneTx,
    recovered: Option<PeerChannelRecvHalf<R>>,
    generation: u64,
) -> InternalServiceResponse {
    {
        let mut map = this.server_connection_map.write();
        let transfer = super::redial::transfer_moving(map.get(&cid), peer_cid);
        let Some(peer) = map
            .get_mut(&cid)
            .and_then(|conn| conn.peers.get_mut(&peer_cid))
        else {
            return failed(
                cid,
                peer_cid,
                request_id,
                "peer disconnected while the media session was rebuilding".to_string(),
            );
        };

        if super::open_may_commit(generation, peer.media_generation, peer.media.is_some()) {
            return match (
                recovered,
                std::mem::replace(&mut peer.udp, UdpState::opening()),
            ) {
                // The pump gave its half back, but a channel that has ended cannot carry the
                // call again: it is treated as the one below.
                (Some(rx), UdpState::Lent { tx, spare }) if !crate::kernel::media::ended(&tx) => {
                    start_session(
                        peer,
                        tx,
                        rx,
                        cid,
                        peer_cid,
                        uuid,
                        request_id,
                        to_client,
                        media_lane,
                        hold_route(this, cid, peer_cid),
                        spare,
                    )
                }
                // The channel ended under the last call. An offer kept beside it (a link
                // dialled again under the call) is raced by the open that follows this answer;
                // with none, the link is re-dialled for a new channel (redial.rs).
                (_ended, UdpState::Lent { spare, .. }) if !spare.is_empty() => {
                    peer.udp = UdpState::Pending(spare);
                    failed(
                        cid,
                        peer_cid,
                        request_id,
                        "the call's channel to this peer ended; another is being taken up (retry shortly)"
                            .to_string(),
                    )
                }
                (_ended, UdpState::Lent { .. }) => {
                    peer.udp = UdpState::Unavailable;
                    no_channel(this, cid, peer_cid, transfer, request_id)
                }
                // A fresh handshake replaced the transport mid-rebuild; the
                // recovered half belongs to the old path and is dropped.
                (_stale, state) => {
                    peer.udp = state;
                    failed(
                        cid,
                        peer_cid,
                        request_id,
                        "the peer transport was replaced while the media session was \
                         rebuilding; retry"
                            .to_string(),
                    )
                }
            };
        }
        // A close (or another open) intervened while the stale session was shutting
        // down; fall through to park the transport outside this lock scope.
    }
    park_recovered_receive_half(this, cid, peer_cid, recovered);
    failed(
        cid,
        peer_cid,
        request_id,
        "the media session was closed while it was being rebuilt; retry".to_string(),
    )
}
