//! `TestTurnServer` (kernel/workspace_relays): the server's credentials come from the workspace
//! server to this agent and stay here; the window is told only timings and transports.

use crate::kernel::requests::HandledRequestResult;
use crate::kernel::server_link::ServerLinks;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    summarize_turn_test, InternalServiceRequest, InternalServiceResponse, TurnTestFailure,
    TurnTestRefusal, TurnTestResponse,
};
use citadel_sdk::prelude::Ratchet;
use uuid::Uuid;

pub(super) fn failure(
    cid: u64,
    request_id: Uuid,
    server_id: String,
    refusal: TurnTestRefusal,
) -> InternalServiceResponse {
    InternalServiceResponse::TurnTestFailure(TurnTestFailure {
        cid,
        request_id: Some(request_id),
        server_id,
        refusal,
    })
}

pub async fn handle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Option<HandledRequestResult> {
    let InternalServiceRequest::TestTurnServer {
        request_id,
        cid,
        server_id,
    } = request
    else {
        return None;
    };
    let response = match test(this, uuid, cid, &server_id).await {
        Ok(attempts) => {
            let (allocation_ms, reachable) = summarize_turn_test(&attempts);
            InternalServiceResponse::TurnTestResponse(TurnTestResponse {
                cid,
                request_id: Some(request_id),
                server_id,
                allocation_ms,
                reachable,
                attempts,
            })
        }
        Err(refusal) => failure(cid, request_id, server_id, refusal),
    };
    Some(HandledRequestResult { response, uuid })
}

async fn test<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    cid: u64,
    server_id: &str,
) -> Result<Vec<citadel_internal_service_types::TurnTestAttempt>, TurnTestRefusal> {
    if !this.attached(cid, uuid) {
        return Err(TurnTestRefusal::Session);
    }
    // A page cannot open TURN sockets: refused before any credential is asked for.
    if cfg!(target_arch = "wasm32") {
        return Err(TurnTestRefusal::Unsupported);
    }
    let relays = this
        .workspace_relays
        .as_ref()
        .ok_or(TurnTestRefusal::NotConfigured)?;
    let link = ServerLinks::new(this.server_connection_map.clone());
    let grant = relays
        .test_relay(cid, server_id, &link)
        .await
        .map_err(|reason| TurnTestRefusal::NoCredentials { reason })?;
    #[cfg(not(target_arch = "wasm32"))]
    {
        Ok(crate::kernel::workspace_relays::probe::allocate_each(&grant).await)
    }
    #[cfg(target_arch = "wasm32")]
    {
        drop(grant);
        unreachable!("refused above")
    }
}
