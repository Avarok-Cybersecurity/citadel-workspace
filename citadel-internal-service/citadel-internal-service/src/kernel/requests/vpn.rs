//! `GetVpnSettings`, `SetVpnSettings` and `VpnAct`: an account's VPN on this agent, for the
//! session's own windows only (the ownership gate in `mod.rs` refuses every other window with
//! [`not_yours`]). An agent built without the `vpn` feature answers `NotBuilt`.

use crate::kernel::requests::HandledRequestResult;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::vpn::VpnFailureReason;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, VpnFailure, VpnSupport,
};
use citadel_sdk::prelude::Ratchet;
use uuid::Uuid;

pub async fn handle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Option<HandledRequestResult> {
    let response = answer(this, request).await;
    Some(HandledRequestResult { response, uuid })
}

#[cfg(feature = "vpn")]
async fn answer<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    request: InternalServiceRequest,
) -> InternalServiceResponse {
    use crate::kernel::conversations::kv::HostKv;
    use crate::kernel::vpn::respond::{respond, Context};
    let (cid, request_id) = ids(&request);
    let store = HostKv::account(this.host_io(), cid);
    use crate::kernel::vpn::drive;
    use crate::kernel::vpn::start::helper_socket;
    let (server, advertised) = this
        .server_connection_map
        .read()
        .get(&cid)
        .map_or((None, None), |conn| {
            (drive::server_key(conn), conn.vpn_list.clone())
        });
    let workspace_servers = crate::kernel::vpn::advertised::listed(advertised.as_ref());
    let read = || {
        current_reading(
            drive::ours_holds(&this.server_connection_map),
            helper_socket(this),
        )
    };
    let mut reading = read().await;
    if crate::kernel::vpn::helper_approval::is_for(&request, reading) {
        use crate::kernel::vpn::helper_approval::{ask, outcome};
        let asked = ask().await;
        reading = read().await;
        if let Err(reason) = outcome(asked, reading.support) {
            return failure(cid, request_id, reason);
        }
    }
    let cx = Context {
        store: &store,
        support: reading.support,
        unfit: reading.unfit,
        held: reading.held,
        server: server.as_deref(),
        workspace_servers: &workspace_servers,
        tunnel: drive::tunnel_status(this, cid),
        advertised: advertised.as_ref(),
    };
    let answer = respond(cx, request.clone()).await;
    drive::after(this, cid, &request, &answer, reading.support).await;
    answer
}

#[cfg(not(feature = "vpn"))]
async fn answer<T: IOInterface + Sync, R: Ratchet>(
    _this: &CitadelWorkspaceService<T, R>,
    request: InternalServiceRequest,
) -> InternalServiceResponse {
    let (cid, request_id) = ids(&request);
    failure(cid, request_id, VpnFailureReason::NotBuilt)
}

/// The greeting's `vpn` field: absent from a build without VPN. A window greets an agent whose
/// helper is the system's own; an unattended agent has no windows.
#[cfg(feature = "vpn")]
pub(crate) async fn greeting_support<R: Ratchet>(
    sessions: &parking_lot::RwLock<std::collections::HashMap<u64, crate::kernel::Connection<R>>>,
) -> Option<VpnSupport> {
    let ours = crate::kernel::vpn::drive::ours_holds(sessions);
    let socket = citadel_vpn_helper_client::socket_path().map(std::path::Path::to_path_buf);
    Some(current_reading(ours, socket).await.support)
}

/// This agent's support now, read from the helper the session's tunnel would use.
#[cfg(feature = "vpn")]
pub(crate) async fn support_now<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
) -> VpnSupport {
    use crate::kernel::vpn::{drive::ours_holds, start::helper_socket};
    current_reading(ours_holds(&this.server_connection_map), helper_socket(this))
        .await
        .support
}

/// How long a status check waits for the helper to greet.
#[cfg(feature = "vpn")]
const HELPER_STATUS_DEADLINE: std::time::Duration = std::time::Duration::from_secs(2);

/// What the helper says now, asked off the event loop: its client blocks.
#[cfg(feature = "vpn")]
async fn current_reading(
    ours: bool,
    socket: Option<std::path::PathBuf>,
) -> crate::kernel::vpn::support::Reading {
    use crate::kernel::vpn::support::{read, this_build, DeviceSource};
    use citadel_vpn_helper_client::HelperStatus;
    let device = this_build();
    if device == DeviceSource::None {
        return read(device, ours, || HelperStatus::Missing);
    }
    let status = match crate::rt::spawn_blocking(move || helper_status(socket)).await {
        Ok(status) => status,
        Err(why) => {
            log::warn!(target: "citadel", "[VPN] the helper's status check did not finish: {why}");
            HelperStatus::Missing
        }
    };
    crate::kernel::vpn::support::Reading {
        unfit: crate::kernel::vpn::own_connections::unfit(),
        ..read(device, ours, || status)
    }
}

#[cfg(all(feature = "vpn", unix))]
fn helper_status(socket: Option<std::path::PathBuf>) -> citadel_vpn_helper_client::HelperStatus {
    match socket {
        Some(socket) => {
            let status = citadel_vpn_helper_client::status(&socket, HELPER_STATUS_DEADLINE);
            // With no helper to say so: this agent did not come from the package that brings one.
            #[cfg(target_os = "linux")]
            if status == citadel_vpn_helper_client::HelperStatus::Missing
                && matches!(citadel_vpn_helper_client::agent_group::given(), Ok(false))
            {
                return citadel_vpn_helper_client::HelperStatus::NotTheAgent;
            }
            status
        }
        None => citadel_vpn_helper_client::HelperStatus::Missing,
    }
}

/// No helper serves this platform yet (Windows is phase 2).
#[cfg(all(feature = "vpn", not(unix)))]
fn helper_status(_: Option<std::path::PathBuf>) -> citadel_vpn_helper_client::HelperStatus {
    citadel_vpn_helper_client::HelperStatus::Missing
}

#[cfg(not(feature = "vpn"))]
pub(crate) async fn greeting_support<R: Ratchet>(
    _sessions: &parking_lot::RwLock<std::collections::HashMap<u64, crate::kernel::Connection<R>>>,
) -> Option<VpnSupport> {
    None
}

/// The answer to a window that is not attached to the session it named.
pub(crate) fn not_yours(cid: u64, request_id: Uuid) -> InternalServiceResponse {
    failure(cid, request_id, VpnFailureReason::NotYourSession)
}

fn failure(cid: u64, request_id: Uuid, reason: VpnFailureReason) -> InternalServiceResponse {
    InternalServiceResponse::VpnSettingsFailure(VpnFailure {
        cid,
        request_id: Some(request_id),
        reason,
    })
}

fn ids(request: &InternalServiceRequest) -> (u64, Uuid) {
    match request {
        InternalServiceRequest::GetVpnSettings { request_id, cid }
        | InternalServiceRequest::SetVpnSettings {
            request_id, cid, ..
        }
        | InternalServiceRequest::VpnAct {
            request_id, cid, ..
        } => (*cid, *request_id),
        _ => unreachable!("dispatched by variant"),
    }
}
