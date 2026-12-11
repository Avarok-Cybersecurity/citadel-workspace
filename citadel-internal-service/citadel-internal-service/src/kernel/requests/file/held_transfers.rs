//! `HeldFileTransfers`: which file transfers the agent holds for a session.
//!
//! Streams come from the session's log (kernel/held_transfers.rs); offers are
//! the object ids whose handler still waits for an answer, over the server and
//! over every peer link. A session this agent does not hold is a failure, never
//! an empty answer: "holds nothing" would end every transfer the page shows.

use crate::kernel::requests::HandledRequestResult;
use crate::kernel::{CitadelWorkspaceService, Connection};
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    HeldFileTransfersFailure, HeldFileTransfersSuccess, InternalServiceRequest,
    InternalServiceResponse,
};
use citadel_sdk::prelude::{ObjectId, Ratchet};
use std::collections::HashMap;
use uuid::Uuid;

pub async fn handle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Option<HandledRequestResult> {
    let InternalServiceRequest::HeldFileTransfers { request_id, cid } = request else {
        unreachable!("Should never happen if programmed properly")
    };
    let response = answer(&this.server_connection_map.read(), cid, request_id);
    Some(HandledRequestResult { response, uuid })
}

pub(crate) fn answer<R: Ratchet>(
    sessions: &HashMap<u64, Connection<R>>,
    cid: u64,
    request_id: Uuid,
) -> InternalServiceResponse {
    let Some(conn) = sessions.get(&cid) else {
        return InternalServiceResponse::HeldFileTransfersFailure(HeldFileTransfersFailure {
            cid,
            request_id: Some(request_id),
            message: format!("This agent holds no session {cid}"),
        });
    };
    let (moving, finished) = conn.held_transfers.snapshot();
    InternalServiceResponse::HeldFileTransfersSuccess(HeldFileTransfersSuccess {
        cid,
        request_id: Some(request_id),
        moving,
        finished,
        offers: offers(conn),
    })
}

fn offers<R: Ratchet>(conn: &Connection<R>) -> Vec<ObjectId> {
    let mut ids: Vec<ObjectId> = conn
        .c2s_file_transfer_handlers
        .keys()
        .chain(conn.peers.values().flat_map(|p| p.handler_map.keys()))
        .copied()
        .collect();
    ids.sort_unstable_by_key(|id| id.0);
    ids
}
