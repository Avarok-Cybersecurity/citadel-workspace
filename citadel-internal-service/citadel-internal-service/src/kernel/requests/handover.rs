//! The handover requests (kernel/handover, docs/AGENT-HANDOVER.md), answered only to a page:
//! on the installed agent, a connection whose handshake carried an Origin the agent's
//! `OriginPolicy` admitted; on the in-page agent, its own page, the only client it has. A native
//! client has no browser store to hand over to, and is refused.

use crate::kernel::handover::respond;
use crate::kernel::requests::HandledRequestResult;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    HandoverRefusal, InternalServiceRequest, InternalServiceResponse,
};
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
    // Records that are lent (a mirror) come with a lease to renew; these are the other agent's
    // from here on.
    let gives = matches!(
        request,
        InternalServiceRequest::ExportAccountRecords {
            renew_lease_for_ms: None,
            ..
        }
    );
    let takes = matches!(request, InternalServiceRequest::ImportAccountRecords { .. });
    let still = match from_a_page && (gives || takes) {
        true => Some(this.ilm_hosts.stand_still().await),
        false => None,
    };
    let side = match &still {
        Some(still) if !still.ended => Err((
            HandoverRefusal::Store,
            "a conversation is still being written down".to_string(),
        )),
        _ => side,
    };
    let response = respond(side, request, crate::kernel::resume::wall_clock_ms()).await;
    // A message taken in after the records were read would be acknowledged, and be in none.
    let given = matches!(
        response,
        Some(InternalServiceResponse::AccountRecordsExported(_))
    );
    let hosted = still.map(|still| still.accounts).unwrap_or_default();
    if !given {
        for cid in hosted {
            this.host_ilm_for(cid).await;
        }
    }
    let response = response?;
    Some(HandledRequestResult { response, uuid })
}
