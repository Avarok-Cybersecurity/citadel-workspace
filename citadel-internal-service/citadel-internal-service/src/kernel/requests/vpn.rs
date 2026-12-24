//! `GetVpnSettings`, `SetVpnSettings` and `VpnAct`: an account's VPN on this agent, for the
//! session's own windows only (the ownership gate in `mod.rs` refuses every other window with
//! [`not_yours`]). An agent built without the `vpn` feature answers `NotBuilt`.

use crate::kernel::requests::HandledRequestResult;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::vpn::VpnFailureReason;
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse, VpnFailure};
use citadel_sdk::prelude::Ratchet;
use uuid::Uuid;

pub async fn handle<T: IOInterface + Sync, R: Ratchet>(
    _this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Option<HandledRequestResult> {
    let (cid, request_id) = ids(&request);
    let response = failure(cid, request_id, VpnFailureReason::NotBuilt);
    Some(HandledRequestResult { response, uuid })
}

/// The answer to a window that is not attached to the session it named.
pub(crate) fn not_yours(cid: u64, request_id: Uuid) -> InternalServiceResponse {
    failure(cid, request_id, VpnFailureReason::NotYourSession)
}

fn failure(cid: u64, request_id: Uuid, reason: VpnFailureReason) -> InternalServiceResponse {
    InternalServiceResponse::VpnSettingsFailure(VpnFailure {
        cid,
        request_id: Some(request_id),
        reason,
    })
}

fn ids(request: &InternalServiceRequest) -> (u64, Uuid) {
    match request {
        InternalServiceRequest::GetVpnSettings { request_id, cid }
        | InternalServiceRequest::SetVpnSettings {
            request_id, cid, ..
        }
        | InternalServiceRequest::VpnAct {
            request_id, cid, ..
        } => (*cid, *request_id),
        _ => unreachable!("dispatched by variant"),
    }
}
