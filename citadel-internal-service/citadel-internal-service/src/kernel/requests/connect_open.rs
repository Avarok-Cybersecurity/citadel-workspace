//! What a `Connect` answers without dialling: a session the agent already holds, to a window it
//! may be handed to, or a refusal.

use crate::kernel::membership::subscribers_of;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_types::{
    ConnectFailure, InternalServiceResponse, SessionAlreadyActive,
};
use citadel_sdk::prelude::Ratchet;
use uuid::Uuid;

/// Whether `window` is already attached to session `cid`. One that is and offers nothing asks
/// for what it has: the session, up or on its way back. Judging it would refuse the window its
/// own session, and a sign-in of its own would race the reconnect. Any other window has to
/// prove the account (kernel/sign_in/proof.rs).
pub(super) fn attached<T, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    window: Uuid,
) -> bool {
    subscribers_of(this, cid).is_some_and(|windows| windows.contains(window))
}

/// Lets the frontend handle it gracefully (e.g. redirect to the workspace).
pub(super) fn already_active(
    cid: u64,
    username: &str,
    request_id: Uuid,
) -> InternalServiceResponse {
    InternalServiceResponse::SessionAlreadyActive(SessionAlreadyActive {
        cid,
        username: username.to_string(),
        message:
            "Session already active. Use the navbar to switch sessions or proceed to workspace."
                .to_string(),
        request_id: Some(request_id),
    })
}

/// A refusal that names no session: it says nothing of who is signed in here.
pub(super) fn refused(message: String, request_id: Uuid) -> InternalServiceResponse {
    InternalServiceResponse::ConnectFailure(ConnectFailure {
        cid: 0,
        message,
        request_id: Some(request_id),
        reason_code: None,
        admission_challenge: None,
    })
}
