//! The handover requests (kernel/handover, docs/AGENT-HANDOVER.md), answered only to a page:
//! on the installed agent, a connection whose handshake carried an Origin the agent's
//! `OriginPolicy` admitted; on the in-page agent, its own page, the only client it has. A native
//! client has no browser store to hand over to, and is refused.

use crate::kernel::handover::respond;
use crate::kernel::requests::HandledRequestResult;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{HandoverRefusal, InternalServiceRequest};
use citadel_sdk::prelude::Ratchet;
use uuid::Uuid;

pub async fn handle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Option<HandledRequestResult> {
    let from_a_page = cfg!(target_arch = "wasm32") || this.control_origins.origin(&uuid).is_some();
    let side = if from_a_page {
        this.handover_side()
    } else {
        Err((
            HandoverRefusal::NotAPage,
            "account records are handed only to an admitted browser page".to_string(),
        ))
    };
    let response = respond(side, request, crate::kernel::resume::wall_clock_ms()).await?;
    Some(HandledRequestResult { response, uuid })
}
