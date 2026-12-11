//! The in-page agent's answer to the updater's requests (requests/update.rs on native): there is
//! no updater to ask, so every request gets a status saying why, never a silent drop.

use crate::kernel::requests::HandledRequestResult;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, UpdateStatus,
};
use citadel_sdk::prelude::Ratchet;
use uuid::Uuid;

pub(crate) const NO_UPDATER: &str =
    "The in-page agent has no updater: it is updated with the page that serves it";

pub async fn handle<T, R: Ratchet>(
    _this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Option<HandledRequestResult> {
    let request_id = *request.request_id()?;
    Some(HandledRequestResult {
        response: InternalServiceResponse::UpdateStatus(UpdateStatus {
            cid: 0,
            current: env!("CARGO_PKG_VERSION").to_string(),
            available: None,
            auto_install: false,
            last_checked: None,
            last_error: Some(NO_UPDATER.to_string()),
            request_id: Some(request_id),
        }),
        uuid,
    })
}
