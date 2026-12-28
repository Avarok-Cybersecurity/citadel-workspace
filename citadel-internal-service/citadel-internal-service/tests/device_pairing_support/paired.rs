//! A whole pairing, start to finish, for a test of what the new device can do afterwards.

use super::*;
use crate::identity::{open, signed_in};
use citadel_internal_service_test_common::pq_window::Window;
use std::net::SocketAddr;

/// A pairing both people confirmed: the new device has only to open its grant.
pub struct Granted {
    pub phone: End,
    join_id: Uuid,
    grant_b64: String,
    pub device_id_hex: String,
}

/// The account signed in at `first` grants the device at `agent` a place in it.
pub async fn grant(
    first: Window,
    cid: u64,
    agent: SocketAddr,
) -> Result<(Window, Granted), Box<dyn Error>> {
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
    let granted = Granted {
        phone,
        join_id,
        grant_b64: grant.grant_b64,
        device_id_hex: grant.device_id_hex,
    };
    Ok((Window::over(first.sink, first.stream), granted))
}

/// The new device opens its grant: its window, signed in, or why it was refused.
pub async fn join(granted: Granted) -> Result<Result<Window, String>, Box<dyn Error>> {
    let mut phone = granted.phone;
    let request = join_grant(granted.join_id, granted.grant_b64);
    let InternalServiceRequest::DeviceJoinGrant { request_id, .. } = &request else {
        unreachable!()
    };
    let request_id = *request_id;
    let joined = ask(&mut phone.sink, &mut phone.stream, request, |r| {
        matches!(r, InternalServiceResponse::DeviceJoined(_)).then_some(())
    })
    .await?;
    if let Err(refused) = joined {
        return Ok(Err(refused));
    }
    signed_in(&mut phone.stream, request_id).await??;
    Ok(Ok(Window::over(phone.sink, phone.stream)))
}

/// Pairs the device at `agent` with the account signed in at `first`; its window, as
/// the pairing left it: signed in. With the new device's id.
pub async fn paired(
    first: Window,
    cid: u64,
    agent: SocketAddr,
) -> Result<(Window, Window, String), Box<dyn Error>> {
    let (first, granted) = grant(first, cid, agent).await?;
    let device_id_hex = granted.device_id_hex.clone();
    Ok((first, join(granted).await??, device_id_hex))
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
