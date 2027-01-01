//! The app session account's route: its only subscriber (transport.rs), which speaks for it to
//! the member's windows and signs it out once its session is over.

use super::transport::ServiceTransport;
use crate::kernel::apps::session::core::AppAccount;
use crate::kernel::apps::session::events;
use crate::kernel::apps::session::route::{follow, sign_out};
use crate::kernel::session_route::SessionRoute;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::InternalServiceResponse;
use citadel_sdk::logging::info;
use citadel_sdk::prelude::Ratchet;
use tokio::sync::mpsc::UnboundedReceiver;
use tokio::sync::oneshot;
use uuid::Uuid;

/// Turns what the account's session machinery reports into the member's app session events,
/// until the session is over; then signs the account out if that is what ended it, and gives up
/// its slot. `over` is the session's (`AppSessions::when_over`).
pub(super) fn spawn_route<T: IOInterface + Sync, R: Ratchet>(
    this: CitadelWorkspaceService<T, R>,
    route: Uuid,
    account: AppAccount,
    account_cid: u64,
    rx: UnboundedReceiver<InternalServiceResponse>,
    over: Option<oneshot::Receiver<()>>,
) {
    drop(crate::rt::spawn(async move {
        let ended = follow(rx, over, |response| {
            deliver(&this, account.session, response)
        })
        .await;
        if ended {
            let transport = ServiceTransport { this: &this };
            let close = || transport.close(account_cid);
            sign_out(&this.apps.sessions, &account, account_cid, close).await;
        }
        this.tx_to_localhost_clients.write().remove(&route);
    }));
}

/// Tells the member's windows what `response` means for `session`. False once it is not held.
fn deliver<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    session: u32,
    response: InternalServiceResponse,
) -> bool {
    let sessions = &this.apps.sessions;
    let Some(server_cid) = sessions.server_cid_of(session) else {
        return false;
    };
    let Some(event) = events::translate(server_cid, response) else {
        return true;
    };
    let Some((member_cid, out)) = sessions.on_event(session, event) else {
        return false;
    };
    let delivered = crate::kernel::membership::subscribers_of(this, member_cid)
        .map(|subs| SessionRoute::new(subs, this.tx_to_localhost_clients.clone()).send(out));
    if delivered.is_none_or(|reached| reached.is_empty()) {
        info!(target: "citadel", "[APP-SESSION] {member_cid}: no window to hear session {session}");
    }
    true
}
