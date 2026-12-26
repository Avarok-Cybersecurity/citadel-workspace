//! Holding a session for the windows that keep its token.
//!
//! A session no window has is given to the first connection that claims it
//! (`ClaimSession`), which is how a reloaded page gets its sessions back. A window that
//! has a session can ask that it be held instead: it is given a token
//! (kernel/attach_tokens.rs), and once it has presented that token (`AttachSession`, which
//! a page does when it has stored it) the session, when no window has it, goes only to a
//! connection that presents a token or the account's sign-in. A held session stays held
//! across a restart of an agent that keeps its sessions (kernel/kept_sessions).
//!
//! Only a connection the session is attached to may ask: holding is that window's
//! decision about its own session. A session nobody held is claimed as before, which is
//! what a page from before this request expects.

use crate::kernel::requests::connection_management::refusal;
use crate::kernel::requests::signed_in::signed_in_here;
use crate::kernel::requests::HandledRequestResult;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{InternalServiceResponse, SessionAttached, SessionRole};
use citadel_sdk::prelude::Ratchet;
use uuid::Uuid;

/// What a claim of a held session with no window is told.
pub(crate) fn held_refusal(session_cid: u64) -> String {
    format!("Session {session_cid} is held: it is joined with its token or by signing in")
}

pub(super) fn hold_session<T: IOInterface, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    conn_id: Uuid,
    request_id: Uuid,
    session_cid: u64,
) -> Option<HandledRequestResult> {
    let signed_in = signed_in_here(this, conn_id, session_cid);
    let held = {
        let mut map = this.server_connection_map.write();
        let attached = map
            .get_mut(&session_cid)
            .filter(|conn| conn.subscribers.members().contains(&conn_id));
        attached.map(|conn| {
            let primary = conn.subscribers.primary() == Some(conn_id);
            (conn.attach_tokens.hold(signed_in), primary)
        })
    };
    let error = match held {
        Some((Some(token), primary)) => {
            let role = match primary {
                true => SessionRole::Primary,
                false => SessionRole::Secondary,
            };
            return Some(HandledRequestResult {
                response: InternalServiceResponse::SessionAttached(SessionAttached {
                    cid: session_cid,
                    role,
                    token,
                    request_id: Some(request_id),
                }),
                uuid: conn_id,
            });
        }
        Some((None, _)) => "The agent could not create a session token".to_string(),
        None => format!("Session {session_cid} is not attached to this connection"),
    };
    Some(refusal(session_cid, request_id, conn_id, error))
}
