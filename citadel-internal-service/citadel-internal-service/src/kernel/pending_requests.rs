//! Requests to connect that this agent's accounts have not answered.
//!
//! One arrives whether or not a window is there to see it: the agent signs its accounts in by
//! itself, and what the server held for an account is handed over then. So each is kept until it is
//! answered, and every window that takes up the session is told of those still waiting.

use crate::kernel::responses::peer_event::send_response_for_session;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    InternalServiceResponse, PeerRegisterNotification, PeerRegisterSuccess,
};
use citadel_sdk::logging::info;
use citadel_sdk::prelude::{NetworkError, PeerConnectionType, PeerSignal, Ratchet, Ticket};
use uuid::Uuid;

fn asks(cid: u64, peer_cid: u64, peer_username: String) -> InternalServiceResponse {
    InternalServiceResponse::PeerRegisterNotification(PeerRegisterNotification {
        cid,
        peer_cid,
        peer_username,
        request_id: None,
    })
}

/// `peer_cid` asks `cid`: kept for the answer (`PeerRegisterRespond`), and its windows are told.
pub(crate) async fn received<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    (cid, peer_cid): (u64, u64),
    peer_username: String,
    ticket: Ticket,
) -> Result<(), NetworkError> {
    info!(target: "citadel", "User {cid:?} received Register Request from {peer_cid:?}");
    // As it came from the SDK: `responses::peer_register` turns it round.
    let request = PeerSignal::PostRegister {
        peer_conn_type: PeerConnectionType::LocalGroupPeer {
            session_cid: peer_cid,
            peer_cid: cid,
        },
        inviter_username: peer_username.clone(),
        invitee_username: None,
        ticket_opt: Some(ticket),
        invitee_response: None,
    };
    let _ = this
        .pending_peer_registrations
        .write()
        .insert((cid, peer_cid), request);
    send_response_for_session(this, asks(cid, peer_cid, peer_username), cid, None).await
}

/// `peer_cid` accepted a request of `cid`'s that no longer had anyone waiting on it here: the
/// answer came after the wait for it ended.
pub(crate) async fn accepted_late<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    (cid, peer_cid): (u64, u64),
    peer_username: String,
) -> Result<(), NetworkError> {
    info!(target: "citadel", "User {cid:?}: {peer_cid:?} accepted an earlier Register Request");
    answered(this, cid, peer_cid);
    let success = InternalServiceResponse::PeerRegisterSuccess(PeerRegisterSuccess {
        cid,
        peer_cid,
        peer_username,
        request_id: None,
    });
    send_response_for_session(this, success, cid, None).await
}

/// `cid` and `peer_cid` are connected now, so `peer_cid`'s request waits no longer.
pub(crate) fn answered<T: IOInterface, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    peer_cid: u64,
) {
    let _ = this
        .pending_peer_registrations
        .write()
        .remove(&(cid, peer_cid));
}

/// Tells the window `conn_id`, which has just taken up `cid`, who is waiting for its answer.
pub(crate) fn tell<T: IOInterface, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    conn_id: Uuid,
) {
    let waiting: Vec<InternalServiceResponse> = this
        .pending_peer_registrations
        .read()
        .iter()
        .filter(|((asked, _), _)| *asked == cid)
        .filter_map(|((_, peer_cid), request)| match request {
            PeerSignal::PostRegister {
                inviter_username, ..
            } => Some(asks(cid, *peer_cid, inviter_username.clone())),
            _ => None,
        })
        .collect();
    let windows = this.tx_to_localhost_clients.read();
    let Some(window) = windows.get(&conn_id) else {
        return;
    };
    for request in waiting {
        if window.send(request).is_err() {
            return;
        }
    }
}
