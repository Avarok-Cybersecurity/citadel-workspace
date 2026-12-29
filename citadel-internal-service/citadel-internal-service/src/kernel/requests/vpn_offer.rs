//! `GetVpnOffer` and `SetVpnOffer`: lending this computer's line, for the session's own windows
//! only. An agent built without the `vpn` feature answers `NotBuilt`.

use crate::kernel::requests::HandledRequestResult;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::vpn_offer::{VpnOfferFailure, VpnOfferRefusal};
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use citadel_sdk::prelude::Ratchet;
use uuid::Uuid;

pub async fn handle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Option<HandledRequestResult> {
    let response = answer(this, uuid, request).await;
    Some(HandledRequestResult { response, uuid })
}

pub(crate) async fn answer<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    window: Uuid,
    request: InternalServiceRequest,
) -> InternalServiceResponse {
    let (ids, set) = match request {
        InternalServiceRequest::GetVpnOffer { request_id, cid } => ((cid, request_id), None),
        InternalServiceRequest::SetVpnOffer {
            request_id,
            cid,
            offer,
        } => ((cid, request_id), Some(offer)),
        _ => unreachable!("dispatched by variant"),
    };
    respond(this, window, ids, set).await
}

#[cfg(feature = "vpn")]
use crate::kernel::vpn::lend::respond;

#[cfg(not(feature = "vpn"))]
async fn respond<T: IOInterface + Sync, R: Ratchet>(
    _this: &CitadelWorkspaceService<T, R>,
    _window: Uuid,
    (cid, request_id): (u64, Uuid),
    _set: Option<citadel_internal_service_types::VpnOffer>,
) -> InternalServiceResponse {
    failure(cid, request_id, VpnOfferRefusal::NotBuilt)
}

/// The answer to a window that is not attached to the session it named.
pub(crate) fn not_yours(cid: u64, request_id: Uuid) -> InternalServiceResponse {
    failure(cid, request_id, VpnOfferRefusal::NotYourSession)
}

fn failure(cid: u64, request_id: Uuid, reason: VpnOfferRefusal) -> InternalServiceResponse {
    InternalServiceResponse::VpnOfferFailure(VpnOfferFailure {
        cid,
        request_id: Some(request_id),
        reason,
    })
}
