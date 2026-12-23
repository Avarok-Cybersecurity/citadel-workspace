//! Opening a media session the way a window does: a `PathPending` refusal means the two are
//! still looking for a path, and is asked again (`MediaRefusal::PathPending`: "Ask again: it
//! opens once there is one, or is refused with the reason there is none").

use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, MediaRefusal, MediaSessionClosed,
    MediaSessionFailed, MediaSessionOpened, PeerTurnConfig,
};
use std::time::Duration;
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender};
use uuid::Uuid;

/// How long a window waits between asks while the path is pending.
pub const PENDING_POLL: Duration = Duration::from_secs(1);

/// What an open came to, and how many times it was asked.
#[derive(Debug)]
pub struct Asked<T> {
    pub result: T,
    pub asks: u32,
}

/// Opens a media session with `peer_cid`, carrying `turn`, asking again while the answer is
/// `PathPending` and `within` has not passed. `Err` is the last refusal.
pub async fn open_media_with(
    tx: &UnboundedSender<InternalServiceRequest>,
    rx: &mut UnboundedReceiver<InternalServiceResponse>,
    cid: u64,
    peer_cid: u64,
    turn: Option<PeerTurnConfig>,
    within: Duration,
) -> Asked<Result<MediaSessionOpened, MediaSessionFailed>> {
    open_media_as(tx, rx, cid, peer_cid, turn, false, within).await
}

/// [`open_media_with`], saying whether this window takes the session over from another window
/// of its session (`MediaOpen::take_over`).
pub async fn open_media_as(
    tx: &UnboundedSender<InternalServiceRequest>,
    rx: &mut UnboundedReceiver<InternalServiceResponse>,
    cid: u64,
    peer_cid: u64,
    turn: Option<PeerTurnConfig>,
    take_over: bool,
    within: Duration,
) -> Asked<Result<MediaSessionOpened, MediaSessionFailed>> {
    let deadline = tokio::time::Instant::now() + within;
    let mut asks = 0;
    loop {
        asks += 1;
        let request_id = Uuid::new_v4();
        tx.send(InternalServiceRequest::MediaOpen {
            request_id,
            cid,
            peer_cid,
            turn: turn.clone(),
            take_over,
            call_id: None,
        })
        .expect("the service is gone");
        let answer = tokio::time::timeout_at(deadline, answer_to(rx, request_id))
            .await
            .unwrap_or_else(|_| panic!("{cid}: no answer to MediaOpen within {within:?}"));
        match answer {
            Err(failed)
                if failed.refusal == Some(MediaRefusal::PathPending)
                    && tokio::time::Instant::now() + PENDING_POLL < deadline =>
            {
                tokio::time::sleep(PENDING_POLL).await;
            }
            result => return Asked { result, asks },
        }
    }
}

async fn answer_to(
    rx: &mut UnboundedReceiver<InternalServiceResponse>,
    request_id: Uuid,
) -> Result<MediaSessionOpened, MediaSessionFailed> {
    loop {
        match rx.recv().await.expect("the service is gone") {
            InternalServiceResponse::MediaSessionOpened(o) if o.request_id == Some(request_id) => {
                return Ok(o)
            }
            InternalServiceResponse::MediaSessionFailed(f) if f.request_id == Some(request_id) => {
                return Err(f)
            }
            _ => {}
        }
    }
}

/// Hangs up: closes the media session with `peer_cid`, as a window's End button does, and waits
/// `within` for the service to say it closed.
pub async fn close_media(
    tx: &UnboundedSender<InternalServiceRequest>,
    rx: &mut UnboundedReceiver<InternalServiceResponse>,
    cid: u64,
    peer_cid: u64,
    within: Duration,
) -> MediaSessionClosed {
    let request_id = Uuid::new_v4();
    tx.send(InternalServiceRequest::MediaClose {
        request_id,
        cid,
        peer_cid,
    })
    .expect("the service is gone");
    let closed = async {
        loop {
            match rx.recv().await.expect("the service is gone") {
                InternalServiceResponse::MediaSessionClosed(c)
                    if c.request_id == Some(request_id) =>
                {
                    return c
                }
                _ => {}
            }
        }
    };
    tokio::time::timeout(within, closed)
        .await
        .unwrap_or_else(|_| panic!("{cid}: no answer to MediaClose within {within:?}"))
}
