//! `OperatorStats` (kernel/operator.rs): answered only to an admitted browser page, by an agent
//! whose binary configured an operator key; every other agent says `NotAvailable` and sends nothing.

use crate::kernel::operator::{OperatorAnswer, OperatorRead, OperatorReads};
use crate::kernel::requests::HandledRequestResult;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, OperatorStatsAction, OperatorStatsFailure,
    OperatorStatsRefusal, OperatorStatsResponse,
};
use citadel_sdk::prelude::Ratchet;
use std::sync::Arc;
use uuid::Uuid;

/// What `action` is answered with, given the port (if any) and whether a page asked.
pub(crate) async fn answer(
    port: Option<&Arc<dyn OperatorReads>>,
    from_a_page: bool,
    action: OperatorStatsAction,
) -> Result<OperatorAnswer, OperatorStatsRefusal> {
    let port = match (port, from_a_page) {
        (Some(port), true) => port,
        _ => return Err(OperatorStatsRefusal::NotAvailable),
    };
    match action {
        OperatorStatsAction::Probe => Ok(OperatorAnswer {
            status: 200,
            body: String::new(),
        }),
        OperatorStatsAction::Snapshot => port.read(OperatorRead::Snapshot).await,
        OperatorStatsAction::FetchNew => port.read(OperatorRead::FetchNew).await,
    }
}

pub(crate) fn response(
    request_id: Uuid,
    action: OperatorStatsAction,
    answered: Result<OperatorAnswer, OperatorStatsRefusal>,
) -> InternalServiceResponse {
    match answered {
        Ok(OperatorAnswer { status, body }) => {
            InternalServiceResponse::OperatorStatsResponse(OperatorStatsResponse {
                cid: 0,
                request_id: Some(request_id),
                action,
                status,
                body,
            })
        }
        Err(refusal) => InternalServiceResponse::OperatorStatsFailure(OperatorStatsFailure {
            cid: 0,
            request_id: Some(request_id),
            action,
            refusal,
        }),
    }
}

pub async fn handle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Option<HandledRequestResult> {
    let InternalServiceRequest::OperatorStats { request_id, action } = request else {
        return None;
    };
    // A page only: a native client on this machine is not the dashboard (handover.rs's rule).
    let from_a_page = this.control_origins.origin(&uuid).is_some();
    let answered = answer(this.operator.as_ref(), from_a_page, action).await;
    Some(HandledRequestResult {
        response: response(request_id, action, answered),
        uuid,
    })
}

#[cfg(test)]
#[path = "operator_stats_tests.rs"]
mod tests;
