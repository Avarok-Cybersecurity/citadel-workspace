//! A window opening a call on a supervised pair: a `PathPending` refusal is asked again, as a
//! window does, until the call opens or is refused with a reason.

use super::{peer_connect, Window};
use crate::common;
use crate::support::{expect, Stream};
use citadel_internal_service_connector::connector::WrappedSink;
use citadel_internal_service_connector::io_interface::tcp::TcpIOInterface;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, MediaRefusal,
};
use citadel_sdk::prelude::UdpMode;
use std::error::Error;
use std::time::Duration;
use uuid::Uuid;

/// How long a call may wait for its path before the test gives up on it.
const PATH_WAIT: Duration = Duration::from_secs(60);

/// A dial of `peer_cid` as the page makes it: a call's media needs the datagram path.
pub fn dial(session_cid: u64, contact: u64) -> InternalServiceRequest {
    let mut request = peer_connect(session_cid, contact);
    if let InternalServiceRequest::PeerConnect { udp_mode, .. } = &mut request {
        *udp_mode = UdpMode::Enabled;
    }
    request
}

/// Opens a call from `window` to `peer_cid`; `Err` names why it could not, or that it opened
/// without a datagram path.
pub async fn open_call(window: &mut Window, peer_cid: u64) -> Result<(), Box<dyn Error>> {
    open_call_from((&mut window.sink, &mut window.stream), window.cid, peer_cid).await
}

/// As [`open_call`], from the window of session `cid`.
pub async fn open_call_from(
    (sink, stream): (&mut WrappedSink<TcpIOInterface>, &mut Stream),
    cid: u64,
    peer_cid: u64,
) -> Result<(), Box<dyn Error>> {
    let deadline = tokio::time::Instant::now() + PATH_WAIT;
    loop {
        let request_id = Uuid::new_v4();
        let open = InternalServiceRequest::MediaOpen {
            request_id,
            cid,
            peer_cid,
            turn: None,
            take_over: false,
            call_id: None,
        };
        common::send(sink, open).await?;
        let opened = expect(stream, |r| match r {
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
