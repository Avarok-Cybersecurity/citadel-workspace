//! What an answered VPN request does to the account's tunnel: saved settings start, restart or
//! end it; a pause, a resume or a continue is asked of it. Each change of the tunnel goes to
//! every window of the session as a `VpnNotification`.

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::vpn::{VpnAction, VpnServerChoice, VpnSettings};
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse, VpnSupport};
use citadel_sdk::prelude::Ratchet;

use super::tunnel::ask::{Ask, TunnelStatus};
use super::tunnel::handle::{automatic_server, chosen_server, TunnelHandle};
use crate::kernel::CitadelWorkspaceService;

/// Whether a tunnel of this agent holds the helper: it is the machine's one, and this agent's
/// tunnels are its only callers here.
pub(crate) fn ours_holds<R: Ratchet>(
    sessions: &parking_lot::RwLock<std::collections::HashMap<u64, crate::kernel::Connection<R>>>,
) -> bool {
    sessions
        .read()
        .values()
        .any(|conn| conn.vpn_tunnel.is_some())
}

/// The running tunnel's status, for a view.
pub(crate) fn tunnel_status<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) -> Option<TunnelStatus> {
    let sessions = this.server_connection_map.read();
    let handle = sessions.get(&cid)?.vpn_tunnel.as_ref()?;
    let status = handle.status.borrow().clone();
    Some(status)
}

/// Acts on `request` once it was answered with a view.
pub(crate) async fn after<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    request: &InternalServiceRequest,
    answer: &InternalServiceResponse,
    support: VpnSupport,
) {
    let InternalServiceResponse::VpnSettings(view) = answer else {
        return;
    };
    match request {
        InternalServiceRequest::SetVpnSettings { settings, .. } => {
            let server = match settings.server {
                VpnServerChoice::Automatic => {
                    automatic_server(view.workspace_agreed, &view.offered)
                }
                named => chosen_server(named),
            };
            set(this, cid, settings, server, support).await
        }
        InternalServiceRequest::VpnAct { action, .. } => {
            let ask = match action {
                VpnAction::Pause { seconds } => Ask::Pause { seconds: *seconds },
                VpnAction::Resume => Ask::Resume,
                VpnAction::ContinueDespiteOverlap => Ask::Continue,
                _ => return,
            };
            if let Some(handle) = this
                .server_connection_map
                .read()
                .get(&cid)
                .and_then(|conn| conn.vpn_tunnel.as_ref())
            {
                handle.ask(ask);
            }
        }
        _ => {}
    }
}

pub(crate) async fn set<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    settings: &VpnSettings,
    server: Option<u64>,
    support: VpnSupport,
) {
    let server = server.filter(|_| settings.enabled);
    let wanted = server.filter(|_| support == VpnSupport::Ready);
    let address = {
        let mut sessions = this.server_connection_map.write();
        let Some(conn) = sessions.get_mut(&cid) else {
            return;
        };
        let unchanged = conn
            .vpn_tunnel
            .as_ref()
            .is_some_and(|running| running.settings == *settings);
        if unchanged && wanted.is_some() {
            return;
        }
        // Off, and dropped: the helper puts everything back.
        if let Some(running) = conn.vpn_tunnel.take() {
            running.ask(Ask::TurnOff);
        }
        conn.server_address.clone()
    };
    if let Some(server) = wanted {
        super::start::start(this, cid, server, settings.clone(), &address).await;
    }
}

/// Tells session `conn`'s tunnel, if one runs, that the session left (`SessionAway`) or came
/// back (`SessionBack`): called by the agent's reconnect as it marks the session.
pub(crate) fn session<R: Ratchet>(conn: &crate::kernel::Connection<R>, ask: Ask) {
    if let Some(tunnel) = conn.vpn_tunnel.as_ref() {
        tunnel.ask(ask);
    }
}

/// The tunnel `handle` installs for session `cid`, unless the session is gone.
pub(crate) fn install<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    handle: TunnelHandle,
) -> bool {
    match this.server_connection_map.write().get_mut(&cid) {
        Some(conn) => {
            conn.vpn_tunnel = Some(handle);
            true
        }
        None => false,
    }
}

/// The workspace server's identity as session `conn`'s link holds it: the digest of the key it
/// resumes under, which an identity account holds to the key it pinned.
pub(crate) fn server_key<R: Ratchet>(conn: &crate::kernel::Connection<R>) -> Option<String> {
    conn.resumes_under.map(|id| hex::encode(id.as_bytes()))
}
