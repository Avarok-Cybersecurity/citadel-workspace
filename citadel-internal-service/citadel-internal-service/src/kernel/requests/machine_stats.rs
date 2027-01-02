//! `MachineStats` (kernel/machine): answered to an admitted browser page, signed in or not, and
//! to nothing else that reaches the socket.

use crate::kernel::machine::Machine;
use crate::kernel::requests::HandledRequestResult;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, MachineStatsFailure, MachineStatsResponse,
};
use citadel_sdk::prelude::Ratchet;
use uuid::Uuid;

pub(crate) const PAGES_ONLY: &str = "Only a Citadel page may ask about this computer";

async fn answer(machine: &Machine, from_a_page: bool, request_id: Uuid) -> InternalServiceResponse {
    let figures = match from_a_page {
        true => machine.figures().await,
        false => Err(PAGES_ONLY.to_string()),
    };
    match figures {
        Ok((agent, machine)) => {
            InternalServiceResponse::MachineStatsResponse(MachineStatsResponse {
                cid: 0,
                request_id: Some(request_id),
                agent,
                machine,
            })
        }
        Err(message) => InternalServiceResponse::MachineStatsFailure(MachineStatsFailure {
            cid: 0,
            request_id: Some(request_id),
            message,
        }),
    }
}

pub async fn handle<T, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Option<HandledRequestResult> {
    let InternalServiceRequest::MachineStats { request_id } = request else {
        return None;
    };
    // The handshake's `Origin`, which the origin allowlist admitted (operator_stats.rs's rule).
    let from_a_page = this.control_origins.origin(&uuid).is_some();
    Some(HandledRequestResult {
        response: answer(&this.machine, from_a_page, request_id).await,
        uuid,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_page_is_answered_and_nothing_else_is() {
        let machine = Machine::here();
        let request_id = Uuid::new_v4();
        match answer(&machine, false, request_id).await {
            InternalServiceResponse::MachineStatsFailure(refused) => {
                assert_eq!(refused.message, PAGES_ONLY);
                assert_eq!(refused.request_id, Some(request_id));
            }
            other => panic!("a program that is not a page was told {other:?}"),
        }
        match answer(&machine, true, request_id).await {
            InternalServiceResponse::MachineStatsResponse(told) => {
                assert_eq!(told.request_id, Some(request_id));
                assert!(told.machine.is_some());
            }
            other => panic!("a page was told {other:?}"),
        }
    }
}
