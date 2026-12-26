//! Commit phase of MediaOpen: the code that runs after an unavoidable await
//! (waiting for the UDP channel, or shutting down a stale session) and must
//! therefore re-validate the peer's `media_generation` before installing
//! anything. Split from `open.rs` piecewise to respect the file-size limit.

use super::{failed, opened, park_recovered_receive_half};
use crate::kernel::media::Halves;
use crate::kernel::media::{
    belongs, epoch_of, Binding, MediaLaneTx, MediaOutbound, OfConnection, Offers, PeerMediaSession,
    UdpState,
};
use crate::kernel::{CitadelWorkspaceService, PeerConnection};
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::InternalServiceResponse;
use citadel_io::time::error::Elapsed;
use citadel_sdk::prelude::{OutboundUdpSender, PathHold, PeerChannelRecvHalf, Ratchet, UdpChannel};
use tokio::sync::mpsc::UnboundedSender;
use uuid::Uuid;

pub(super) type ClientSender = UnboundedSender<InternalServiceResponse>;
/// The first live channel's halves, `None` when every offer was withdrawn or ended, or the
/// wait's timeout (media/live_offer.rs).
pub(super) type ChannelOutcome<R> = Result<Option<Halves<R>>, Elapsed>;
/// The offers a call did not take, kept beside it (`UdpState::Lent`).
pub(super) type Spare<R> = Offers<UdpChannel<R>>;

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
    binding: Binding,
) -> InternalServiceResponse {
    match MediaOutbound::new(tx.clone(), epoch_of(binding.generation)) {
        Ok(outbound) => {
            let session = PeerMediaSession::start(
                outbound, rx, cid, peer_cid, owner, binding, to_client, media_lane,
            );
            peer.udp = UdpState::Lent { tx, spare };
            peer.media = Some(Box::new(session));
            peer.media_hold = hold;
            opened(cid, peer_cid, request_id, binding)
        }
        // Config rejection must not strand the connection's only UDP channel:
        // park the halves so the failure is retryable.
        Err(e) => {
            let connection = binding.connection;
            peer.udp = UdpState::Idle {
                tx,
                rx,
                connection,
                spare,
            };
            failed(cid, peer_cid, request_id, e.to_string())
        }
    }
}

/// The answer for a link found with no UDP channel: re-dialled, once per call (redial.rs).
pub(super) fn no_channel<T: IOInterface + Sync, R: Ratchet>(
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
    was_on: OfConnection,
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
                (Some(rx), UdpState::Lent { tx, spare })
                    if !crate::kernel::media::ended(&tx) && belongs(was_on, peer.instance) =>
                {
                    let binding = Binding {
                        connection: was_on,
                        generation,
                    };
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
                        binding,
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
    park_recovered_receive_half(this, cid, peer_cid, recovered, was_on);
    failed(
        cid,
        peer_cid,
        request_id,
        "the media session was closed while it was being rebuilt; retry".to_string(),
    )
}
