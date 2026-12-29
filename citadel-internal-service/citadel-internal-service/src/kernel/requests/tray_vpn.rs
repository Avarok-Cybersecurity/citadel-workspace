//! `NoticeVpn` and `NoticeSetVpn`: the VPN switch outside the page, on the notice plane
//! (requests/notices gates both by the launch token).

use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{InternalServiceResponse, NoticeFailure};
use citadel_sdk::prelude::Ratchet;
use uuid::Uuid;

/// The answer to either request; `set` is what `NoticeSetVpn` asked for.
pub(crate) async fn answer<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    request_id: Uuid,
    set: Option<bool>,
) -> InternalServiceResponse {
    match stands(this, request_id, set).await {
        Ok(shown) => InternalServiceResponse::NoticeVpn(shown),
        Err(message) => InternalServiceResponse::NoticeFailure(NoticeFailure {
            cid: 0,
            message,
            request_id: Some(request_id),
        }),
    }
}

#[cfg(feature = "vpn")]
use crate::kernel::vpn::tray::answer as stands;

#[cfg(not(feature = "vpn"))]
use citadel_internal_service_types::TrayVpn;

/// A build without VPN has no switch to show.
#[cfg(not(feature = "vpn"))]
async fn stands<T: IOInterface + Sync, R: Ratchet>(
    _this: &CitadelWorkspaceService<T, R>,
    request_id: Uuid,
    _set: Option<bool>,
) -> Result<TrayVpn, String> {
    Ok(TrayVpn {
        cid: 0,
        request_id: Some(request_id),
        available: false,
        on: false,
        can_switch: false,
        connecting: false,
        line: String::new(),
        account: None,
        refused: None,
        action: None,
    })
}
