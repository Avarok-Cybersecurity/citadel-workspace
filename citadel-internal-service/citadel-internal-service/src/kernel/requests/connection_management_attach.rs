//! Joining a session another window holds, without taking it away.
//!
//! `ClaimSession` and a live `Connect` re-point a session to the caller, and the
//! window it was taken from stops receiving. `AttachSession` adds the caller to
//! the session's subscribers instead (kernel/session_subscribers.rs), so every
//! window keeps working.
//!
//! It always requires a proof, live session or orphan alike -- the UI only asks
//! when it has one, and an orphan can still be reclaimed proof-free through
//! `ClaimSession`, exactly as before. The proof is either:
//!
//! * what the account's sign-in asks for -- its password, and a security key where its policy
//!   asks for one -- judged by kernel/sign_in/proof.rs. A success mints an attach token.
//! * a token an earlier password attach to this same session minted
//!   (kernel/attach_tokens.rs), so a browser that has joined once is not asked
//!   again while the session lives.
//!
//! A failed proof changes nothing.

use crate::kernel::account_proof::ledger::Earned;
use crate::kernel::pending_requests;
use crate::kernel::requests::connection_management::{live_owner, refusal};
use crate::kernel::requests::connection_management_auth::SessionOwner;
use crate::kernel::requests::HandledRequestResult;
use crate::kernel::session_route::announce_roles;
use crate::kernel::sign_in::proof::{Presented, Verdict, KEY_NEEDED};
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    AttachProof, InternalServiceResponse, SessionAttached, SessionRole,
};
use citadel_sdk::logging::info;
use citadel_sdk::prelude::Ratchet;
use uuid::Uuid;

/// Distinct, so a UI holding a stale token knows to drop it and ask for the
/// password, while a wrong password is reported as one. (Agents before this one said "does not
/// match this session", also of a password they had no way to check.)
pub(crate) const NOT_ACCEPTED: &str = "The server did not accept that sign-in. Check the \
     password; after several wrong tries, wait a minute before the next";
pub(crate) const TOKEN_REFUSED: &str = "This browser's session token is not valid any more";

pub(super) async fn attach_session<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    conn_id: Uuid,
    request_id: Uuid,
    session_cid: u64,
    proof: AttachProof,
    security_key: bool,
) -> Option<HandledRequestResult> {
    let not_found = || {
        refusal(
            session_cid,
            request_id,
            conn_id,
            format!("Session {session_cid} not found"),
        )
    };
    let showing = this.account_proofs.showing();
    // Judged with no lock held: the server may be asked, and it may ask for a key.
    let token = match proof {
        AttachProof::Token(token) => Some(token),
        AttachProof::Password(password) => {
            let presented = Presented {
                // A window with only a key to offer sends an empty password.
                password: (!password.as_ref().is_empty()).then_some(password),
                security_key,
                phrase: None,
            };
            let refuse = match this
                .judge(session_cid, conn_id, request_id, presented)
                .await
            {
                None => return Some(not_found()),
                Some(Verdict::Proven) => None,
                Some(Verdict::Refused) => Some(NOT_ACCEPTED.to_string()),
                Some(Verdict::KeyNeeded) => Some(KEY_NEEDED.to_string()),
                Some(Verdict::Unchecked(why)) => Some(why),
            };
            if let Some(error) = refuse {
                return Some(refusal(session_cid, request_id, conn_id, error));
            }
            None
        }
    };

    let (subscribers, token, earned, displaced) = {
        let mut map = this.server_connection_map.write();
        // Removed during the await (logout or deregister landed first), or another account began
        // under its name.
        let held = map.get_mut(&session_cid);
        let Some(conn) = held.filter(|_| !showing.was_removed(session_cid)) else {
            return Some(not_found());
        };
        let (token, earned) = match token {
            Some(token) => match conn.attach_tokens.present(&token) {
                Some(signed_in) => (token, signed_in.then_some(Earned::Token)),
                None => {
                    let error = TOKEN_REFUSED.to_string();
                    return Some(refusal(session_cid, request_id, conn_id, error));
                }
            },
            None => match conn.attach_tokens.mint(true) {
                Some(token) => (token, Some(Earned::Secret)),
                None => {
                    let error = "The agent could not create a session token".to_string();
                    return Some(refusal(session_cid, request_id, conn_id, error));
                }
            },
        };
        let subscribers = conn.subscribers.clone();
        // Nobody live holds it: the caller takes it, as a claim would. Otherwise
        // it joins the ones that do.
        let displaced = match live_owner(this, subscribers.members()) {
            SessionOwner::Orphaned => subscribers.take_over(conn_id),
            SessionOwner::Live(_) => {
                subscribers.attach(conn_id);
                Vec::new()
            }
        };
        (subscribers, token, earned, displaced)
    };

    if let Some(earned) = earned {
        showing.earned(conn_id, session_cid, earned);
    }
    // Kept, as a claim keeps it, so a later drop of this connection preserves sessions.
    this.orphan_sessions.write().insert(conn_id, true);
    if subscribers.members().len() > 1 || !displaced.is_empty() {
        announce_roles(
            &this.tx_to_localhost_clients,
            session_cid,
            &subscribers,
            &displaced,
        );
    }
    this.host_ilm_for(session_cid).await;
    pending_requests::tell(this, session_cid, conn_id);
    // What is kept to sign the session in again says whether it is held, and by which tokens.
    this.keep_session(session_cid);
    let role = if subscribers.primary() == Some(conn_id) {
        SessionRole::Primary
    } else {
        SessionRole::Secondary
    };
    info!(target: "citadel", "AttachSession: connection {conn_id} joined session {session_cid} as {role:?}");

    Some(HandledRequestResult {
        response: InternalServiceResponse::SessionAttached(SessionAttached {
            cid: session_cid,
            role,
            token,
            request_id: Some(request_id),
        }),
        uuid: conn_id,
    })
}
