//! The device pairing requests (kernel/pairing): `DeviceJoin*` on the new device, and
//! `DeviceApprove*` / `DeviceHandoverComplete` on the primary. Every refusal is a
//! `DevicePairingFailure`, and ends the pairing it names.

pub(super) mod approve;
mod enrol;
mod handover;
mod join;
mod leftover;

use crate::kernel::requests::HandledRequestResult;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    DevicePairingFailure, InternalServiceRequest, InternalServiceResponse,
};
use citadel_sdk::prelude::Ratchet;
use uuid::Uuid;

pub(crate) async fn handle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Option<HandledRequestResult> {
    let (cid, pairing_id, request_id) = names(&request)?;
    let answered = match request {
        InternalServiceRequest::DeviceApproveBegin { .. }
        | InternalServiceRequest::DeviceApproveConfirm { .. }
        | InternalServiceRequest::DeviceHandoverComplete { .. } => {
            approve::answer(this, uuid, request).await
        }
        _ => return join::handle(this, uuid, request).await,
    };
    let response = answered.unwrap_or_else(|message| failure(cid, pairing_id, message, request_id));
    Some(HandledRequestResult { response, uuid })
}

pub(super) fn failure(
    cid: u64,
    pairing_id: Option<Uuid>,
    message: String,
    request_id: Uuid,
) -> InternalServiceResponse {
    InternalServiceResponse::DevicePairingFailure(DevicePairingFailure {
        cid,
        pairing_id,
        message,
        request_id: Some(request_id),
    })
}

/// The session (0 on the new device, which holds none yet), the pairing and the request id.
pub(crate) fn names(request: &InternalServiceRequest) -> Option<(u64, Option<Uuid>, Uuid)> {
    Some(match request {
        InternalServiceRequest::DeviceJoinBegin { request_id, .. } => (0, None, *request_id),
        InternalServiceRequest::DeviceJoinHello {
            request_id,
            pairing_id,
            ..
        }
        | InternalServiceRequest::DeviceJoinConfirm {
            request_id,
            pairing_id,
            ..
        }
        | InternalServiceRequest::DeviceJoinGrant {
            request_id,
            pairing_id,
            ..
        } => (0, Some(*pairing_id), *request_id),
        InternalServiceRequest::DeviceApproveBegin {
            request_id, cid, ..
        } => (*cid, None, *request_id),
        InternalServiceRequest::DeviceApproveConfirm {
            request_id,
            cid,
            pairing_id,
            ..
        }
        | InternalServiceRequest::DeviceHandoverComplete {
            request_id,
            cid,
            pairing_id,
            ..
        } => (*cid, Some(*pairing_id), *request_id),
        _ => return None,
    })
}

/// Unix seconds, the pairing's clock.
pub(crate) fn now_s() -> Result<u64, String> {
    crate::rt::system_now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|since| since.as_secs())
        .map_err(|_| "this device's clock reads before 1970".to_string())
}
