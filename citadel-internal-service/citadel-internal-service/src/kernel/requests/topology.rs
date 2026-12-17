//! `GetNetworkTopology`, `PinPath` and `UnpinPath`: the session's network view and its path pins.

use crate::kernel::requests::HandledRequestResult;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    GetNetworkTopologyFailure, InternalServiceRequest, InternalServiceResponse, PinPathFailure,
    UnpinPathFailure,
};
use citadel_sdk::prelude::Ratchet;
use uuid::Uuid;

pub async fn handle<T: IOInterface + Sync, R: Ratchet>(
    _this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Option<HandledRequestResult> {
    let response = refusal(&request, "the network view is not available yet")?;
    Some(HandledRequestResult { response, uuid })
}

/// The failure answer for one of these requests, for a gate that refuses it.
pub fn refusal(request: &InternalServiceRequest, message: &str) -> Option<InternalServiceResponse> {
    let message = message.to_string();
    Some(match *request {
        InternalServiceRequest::GetNetworkTopology { request_id, cid } => {
            InternalServiceResponse::GetNetworkTopologyFailure(GetNetworkTopologyFailure {
                cid,
                message,
                request_id: Some(request_id),
            })
        }
        InternalServiceRequest::PinPath {
            request_id, cid, ..
        } => InternalServiceResponse::PinPathFailure(PinPathFailure {
            cid,
            message,
            request_id: Some(request_id),
        }),
        InternalServiceRequest::UnpinPath {
            request_id, cid, ..
        } => InternalServiceResponse::UnpinPathFailure(UnpinPathFailure {
            cid,
            message,
            request_id: Some(request_id),
        }),
        _ => return None,
    })
}
