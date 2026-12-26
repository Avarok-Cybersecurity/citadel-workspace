//! A window opening a call on a supervised pair: a `PathPending` refusal is asked again, as a
//! window does, until the call opens or is refused with a reason.

use super::Window;
use crate::common;
use crate::support::expect;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, MediaRefusal,
};
use std::error::Error;
use std::time::Duration;
use uuid::Uuid;

/// How long a call may wait for its path before the test gives up on it.
const PATH_WAIT: Duration = Duration::from_secs(60);

/// Opens a call from `window` to `peer_cid`; `Err` names why it could not, or that it opened
/// without a datagram path.
pub async fn open_call(window: &mut Window, peer_cid: u64) -> Result<(), Box<dyn Error>> {
    let deadline = tokio::time::Instant::now() + PATH_WAIT;
    loop {
        let request_id = Uuid::new_v4();
        let open = InternalServiceRequest::MediaOpen {
            request_id,
            cid: window.cid,
            peer_cid,
            turn: None,
            take_over: false,
            call_id: None,
        };
        common::send(&mut window.sink, open).await?;
        let opened = expect(&mut window.stream, |r| match r {
            InternalServiceResponse::MediaSessionOpened(o) if o.request_id == Some(request_id) => {
                Some(Ok(o.unreliable))
            }
            InternalServiceResponse::MediaSessionFailed(f) if f.request_id == Some(request_id) => {
                Some(Err((f.refusal, f.message)))
            }
            _ => None,
        })
        .await?;
        match opened {
            Ok(true) => return Ok(()),
            Ok(false) => return Err("the call opened with no datagram path".into()),
            Err((Some(MediaRefusal::PathPending), _)) if tokio::time::Instant::now() < deadline => {
                tokio::time::sleep(Duration::from_secs(1)).await;
            }
            Err((_, why)) => return Err(format!("the call could not open: {why}").into()),
        }
    }
}
