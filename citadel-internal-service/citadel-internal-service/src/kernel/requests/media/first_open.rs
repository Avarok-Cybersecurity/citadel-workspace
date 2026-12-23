//! The commit of a first open: what runs after the wait for the UDP channel, under the lock
//! again, and must therefore look at everything that may have moved meanwhile: a close (the
//! generation), a re-handshake (the `Opening` marker) and the connection the peer is reached by.
//! Split from commit.rs piecewise for its length.

use super::commit::{hold_route, no_channel, start_session, ChannelOutcome, ClientSender, Spare};
use super::failed;
use crate::kernel::media::{self, belongs, Binding, MediaLaneTx, OfConnection, UdpState, UDP_WAIT};
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{InternalServiceResponse, MediaRefusal};
use citadel_sdk::logging::info;
use citadel_sdk::prelude::Ratchet;
use uuid::Uuid;

/// What an open is told when the peer came to be reached by another connection while it waited.
const CONNECTION_REPLACED: &str =
    "the connection to this device was replaced while the call was starting; trying on the new one";

/// What an open took out of the peer's state to wait on.
pub(super) struct Waiting<R: Ratchet> {
    pub offers: Spare<R>,
    pub generation: u64,
    /// The connection the peer was reached by when the open began.
    pub connection: OfConnection,
}

/// Waits for a channel of the open's connection, then commits or gives back what it holds.
///
/// Only that connection's offers are raced, and awaited through &mut so those that have not
/// delivered stay alive on a timeout for a later open. Timed on both outcomes: the elapsed time
/// on success is the measurement `UDP_WAIT` is set from.
#[allow(clippy::too_many_arguments)]
pub(super) async fn race_and_finish<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    peer_cid: u64,
    uuid: Uuid,
    request_id: Uuid,
    to_client: ClientSender,
    media_lane: MediaLaneTx,
    waiting: Waiting<R>,
) -> InternalServiceResponse {
    let Waiting {
        mut offers,
        generation,
        connection,
    } = waiting;
    let started = web_time::Instant::now();
    let raced = offers.of(connection);
    let outcome = citadel_io::time::timeout(
        UDP_WAIT,
        offers.first_usable_of(connection, media::live_halves),
    )
    .await;
    let waited = started.elapsed();
    let ready = if outcome.is_ok() {
        "channel ready"
    } else {
        "NO channel"
    };
    info!(
        target: "citadel",
        "[UDP-NEGOTIATION] peer {peer_cid}: {ready} after {waited:?} (budget {UDP_WAIT:?}, {raced} offer(s) of connection {connection:?} raced, {} of replaced connections discarded)",
        offers.superseded()
    );
    finish_first_open(
        this, cid, peer_cid, uuid, request_id, to_client, media_lane, offers, outcome, generation,
        connection,
    )
}

#[allow(clippy::too_many_arguments)]
fn finish_first_open<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    peer_cid: u64,
    uuid: Uuid,
    request_id: Uuid,
    to_client: ClientSender,
    media_lane: MediaLaneTx,
    mut offers: Spare<R>,
    outcome: ChannelOutcome<R>,
    generation: u64,
    connection: OfConnection,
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

    // Offers made while this open waited (the peer dialled again under it) join the ones it
    // still holds, whatever happens next.
    let opening = matches!(peer.udp, UdpState::Opening { .. });
    if let UdpState::Opening { arrived, .. } = &mut peer.udp {
        offers.absorb(std::mem::take(arrived));
    }
    let current = peer.instance;

    // The peer is reached by another connection than the one this open raced: what it won is
    // not a channel to that peer any more. Nothing is installed; the next open races the
    // current connection's offers.
    if opening && peer.media_generation == generation && !belongs(connection, current) {
        offers.keep_only(current);
        peer.udp = UdpState::after_channel_ended(offers);
        return super::refused(
            cid,
            peer_cid,
            request_id,
            CONNECTION_REPLACED.to_string(),
            Some(MediaRefusal::PathPending),
        );
    }

    // Ours only if no close bumped the generation AND no re-handshake replaced
    // the transport out from under our `Opening` marker.
    if peer.media_generation != generation || !opening {
        if opening {
            // A close raced this open. The client believes the call is over, so
            // no session may be installed — but the channel must be preserved
            // for the NEXT call, whichever way the wait ended.
            peer.udp = match outcome {
                Ok(Some((tx, rx))) => UdpState::Idle {
                    tx,
                    rx,
                    connection,
                    spare: offers,
                },
                Ok(None) => UdpState::Unavailable,
                Err(_) => UdpState::Pending(offers),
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
        // The connection's other offers stay beside the call: dropping one would tear its
        // path down when it delivers.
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
            offers,
            Binding {
                connection,
                generation,
            },
        ),
        // Every offer withdrawn: no channel, as on a link that never had one (redial.rs).
        Ok(None) => {
            peer.udp = UdpState::Unavailable;
            no_channel(this, cid, peer_cid, transfer, request_id)
        }
        Err(_) => {
            // The receiver survives the timeout (awaited via &mut), so this is
            // retryable: the channel may simply still be negotiating.
            peer.udp = UdpState::Pending(offers);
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
