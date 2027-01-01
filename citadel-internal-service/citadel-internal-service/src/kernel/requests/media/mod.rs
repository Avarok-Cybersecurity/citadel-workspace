//! Media session request handlers: open, send, close.
//!
//! The transport itself lives in `kernel::media`; this is the request plumbing
//! that owns the session's lifetime inside a peer connection. The invariant
//! all three handlers protect: the peer's UDP halves are issued once per
//! connection, so they are lent to sessions and re-parked on close, never
//! consumed. `media_generation` arbitrates open/close races — every close bumps
//! it, and an open that awaited must see its captured value unchanged before it
//! may install a session.

mod close;
mod commit;
mod first_open;
mod moved;
mod open;
pub(crate) mod ownership;
pub(crate) mod path_gate;
mod redial;
mod relay;
pub(crate) mod renegotiate;
pub(crate) mod wake;

pub use close::{handle_close, park_recovered_receive_half};
pub use open::handle_open;

use crate::kernel::media::{self, Binding, Outgoing, Pushed};
use crate::kernel::requests::HandledRequestResult;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, MediaFramesDroppedNotification,
    MediaRateNotification, MediaRefusal, MediaSessionFailed, MediaSessionOpened,
};
use citadel_sdk::prelude::Ratchet;
use ownership::{send_authorised, OWNED_BY_ANOTHER_WINDOW};
use uuid::Uuid;

pub(crate) fn failed(
    cid: u64,
    peer_cid: u64,
    request_id: Uuid,
    message: String,
) -> InternalServiceResponse {
    refused(cid, peer_cid, request_id, message, None)
}

fn refused(
    cid: u64,
    peer_cid: u64,
    request_id: Uuid,
    message: String,
    refusal: Option<MediaRefusal>,
) -> InternalServiceResponse {
    InternalServiceResponse::MediaSessionFailed(MediaSessionFailed {
        cid,
        peer_cid,
        message,
        refusal,
        request_id: Some(request_id),
    })
}

/// The refusal of a request about a session another window of this session holds.
fn owned_elsewhere(cid: u64, peer_cid: u64, request_id: Uuid) -> InternalServiceResponse {
    refused(
        cid,
        peer_cid,
        request_id,
        OWNED_BY_ANOTHER_WINDOW.to_string(),
        Some(MediaRefusal::OwnedByAnotherWindow),
    )
}

pub(crate) fn opened(
    cid: u64,
    peer_cid: u64,
    request_id: Uuid,
    binding: Binding,
) -> InternalServiceResponse {
    InternalServiceResponse::MediaSessionOpened(MediaSessionOpened {
        cid,
        peer_cid,
        unreliable: true,
        max_frame_bytes: media::MAX_FRAME_BYTES,
        binding: Some(binding.wire()),
        request_id: Some(request_id),
    })
}

pub async fn handle_send<T: IOInterface, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Option<HandledRequestResult> {
    let InternalServiceRequest::MediaSend {
        request_id,
        cid,
        peer_cid,
        track,
        kind,
        timestamp,
        flags,
        payload,
        delivery,
    } = request
    else {
        unreachable!("Should never happen if programmed properly")
    };

    // Frames arrive 30-60 times a second per sender; taking the global write
    // lock for each one made every frame contend with every other handler.
    // Instead, a read lock fetches the session's outbound handle, and the
    // per-session mutex serializes only the packetizer. No await under either.
    // Ownership is checked here, not only at open. A reconnect replaces the
    // session while the previous localhost connection may still have frames in
    // flight; without this, those late frames are injected into the NEW call,
    // which the new owner neither started nor can see the source of.
    let lookup = {
        let map = this.server_connection_map.read();
        map.get(&cid)
            .and_then(|conn| conn.peers.get(&peer_cid))
            .and_then(|peer| peer.media.as_ref())
            .map(|session| (session.owner(), session.outbound()))
    };

    let outbound = match lookup {
        Some((owner, outbound)) if send_authorised(Some(owner), uuid) => outbound,
        Some(_) => {
            return Some(HandledRequestResult {
                response: owned_elsewhere(cid, peer_cid, request_id),
                uuid,
            });
        }
        None => {
            return Some(HandledRequestResult {
                response: failed(
                    cid,
                    peer_cid,
                    request_id,
                    "no media session with this peer; open one before sending frames".to_string(),
                ),
                uuid,
            });
        }
    };

    let takes_rate = delivery.as_ref().is_some_and(|d| d.takes_rate);
    let sender = outbound.lock();
    let result = sender.send_frame(Outgoing {
        track,
        kind,
        timestamp,
        flags,
        payload,
        delivery,
    });
    match result {
        Ok(Pushed::Dropped | Pushed::LateAudio) => Some(HandledRequestResult {
            response: InternalServiceResponse::MediaFramesDroppedNotification(
                MediaFramesDroppedNotification {
                    cid,
                    peer_cid,
                    track,
                    request_id: None,
                },
            ),
            uuid,
        }),
        // Frames are fire-and-forget: acknowledging every one would put a
        // response on the wire per frame — tens per second per track — for
        // information the sender cannot act on. Only failures and drops are reported, and now and
        // then what the link takes.
        Ok(Pushed::Queued | Pushed::Skipped) => {
            let rate = takes_rate.then(|| sender.picture_rate()).flatten()?;
            let notice = MediaRateNotification {
                cid,
                peer_cid,
                picture_bits_per_second: rate,
                request_id: None,
            };
            Some(HandledRequestResult {
                response: InternalServiceResponse::MediaRateNotification(notice),
                uuid,
            })
        }
        Err(e) => Some(HandledRequestResult {
            response: failed(cid, peer_cid, request_id, e.to_string()),
            uuid,
        }),
    }
}

/// Whether an open that has finished awaiting its channel may still install a
/// session.
///
/// `generation` is the value the open recorded before it began waiting. A close
/// arriving during the wait bumps the peer's generation precisely so this
/// comparison fails: the client believes the call is over, and installing a
/// session then would leave a pump decoding frames into a call nobody is in --
/// a zombie that streams forever.
///
/// `already_installed` is the second half: two opens racing must not both
/// commit, or the later one strands the earlier one's pump.
pub(crate) fn open_may_commit(
    generation_at_open: u64,
    generation_now: u64,
    already_installed: bool,
) -> bool {
    generation_at_open == generation_now && !already_installed
}

#[cfg(test)]
mod commit_tests {
    use super::open_may_commit;

    /// A close during the open's await bumps the generation precisely so the
    /// open cannot commit. Without the comparison the pump starts decoding
    /// into a call the client has already ended, and never stops.
    #[test]
    fn a_close_during_the_await_cancels_the_open() {
        assert!(!open_may_commit(7, 8, false));
        assert!(open_may_commit(7, 7, false));
    }

    /// Two opens racing must not both commit; the second would strand the
    /// first one's pump.
    #[test]
    fn an_open_does_not_replace_a_session_that_already_committed() {
        assert!(!open_may_commit(7, 7, true));
    }
}
