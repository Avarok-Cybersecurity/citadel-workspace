//! A whole pairing, start to finish, for a test of what the new device can do afterwards.

use super::*;
use crate::identity::{open, signed_in};
use citadel_internal_service_test_common::pq_window::Window;
use std::net::SocketAddr;

/// Pairs the device at `agent` with the account signed in at `first`; its window, as
/// the pairing left it: signed in. With the new device's id.
pub async fn paired(
    first: Window,
    cid: u64,
    agent: SocketAddr,
) -> Result<(Window, Window, String), Box<dyn Error>> {
    let mut first = End {
        sink: first.sink,
        stream: first.stream,
        cid,
    };
    let (sink, stream) = open(agent).await?;
    let mut phone = End {
        sink,
        stream,
        cid: 0,
    };
    let drop_box = DropBox::default();
    let (join_id, approve_id, _, _) = answered(&mut first, &mut phone, &drop_box, false).await?;
    let confirm = join_confirm(join_id, true);
    ask(&mut phone.sink, &mut phone.stream, confirm, confirmed).await??;
    let confirm = approve_confirm(cid, approve_id, true);
    let grant = ask(&mut first.sink, &mut first.stream, confirm, granted).await??;
    let request = join_grant(join_id, grant.grant_b64);
    let InternalServiceRequest::DeviceJoinGrant { request_id, .. } = &request else {
        unreachable!()
    };
    let request_id = *request_id;
    ask(&mut phone.sink, &mut phone.stream, request, |r| {
        matches!(r, InternalServiceResponse::DeviceJoined(_)).then_some(())
    })
    .await??;
    signed_in(&mut phone.stream, request_id).await??;
    Ok((
        Window::over(first.sink, first.stream),
        Window::over(phone.sink, phone.stream),
        grant.device_id_hex,
    ))
}

/// The primary at `window` removes the device `device_id_hex` from the account.
pub async fn revoke(
    window: &mut Window,
    cid: u64,
    device_id_hex: &str,
) -> Result<(), Box<dyn Error>> {
    let request_id = Uuid::new_v4();
    window
        .send(InternalServiceRequest::RevokeAccountDevice {
            request_id,
            cid,
            device_id_hex: device_id_hex.to_string(),
        })
        .await?;
    match window.next_of(request_id).await? {
        InternalServiceResponse::AccountDeviceRevoked(revoked) if revoked.published => Ok(()),
        other => Err(format!("{other:?}").into()),
    }
}
