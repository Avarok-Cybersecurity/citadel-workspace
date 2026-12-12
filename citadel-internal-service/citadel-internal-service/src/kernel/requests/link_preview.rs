//! `FetchLinkPreview` (kernel/link_preview).

use crate::kernel::requests::HandledRequestResult;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, LinkPreviewFailure, LinkPreviewRefusal,
    LinkPreviewResponse,
};
use citadel_sdk::prelude::Ratchet;
use uuid::Uuid;

pub(super) fn failure(
    cid: u64,
    request_id: Uuid,
    refusal: LinkPreviewRefusal,
) -> InternalServiceResponse {
    InternalServiceResponse::LinkPreviewFailure(LinkPreviewFailure {
        cid,
        request_id: Some(request_id),
        refusal,
    })
}

pub async fn handle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Option<HandledRequestResult> {
    let InternalServiceRequest::FetchLinkPreview {
        request_id,
        cid,
        url,
    } = request
    else {
        return None;
    };
    let made = match (&this.link_previews, this.attached(cid, uuid)) {
        (_, false) => Err(LinkPreviewRefusal::Session),
        (None, true) => Err(LinkPreviewRefusal::NotConfigured),
        (Some(previews), true) => previews.preview(cid, &url).await,
    };
    let response = match made {
        Ok(preview) => InternalServiceResponse::LinkPreviewResponse(LinkPreviewResponse {
            cid,
            request_id: Some(request_id),
            preview,
        }),
        Err(refusal) => failure(cid, request_id, refusal),
    };
    Some(HandledRequestResult { response, uuid })
}
