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
    let (cid, _) = ids(&request);
    let store = HostKv::account(this.host_io(), cid);
    // The server's identity as this session's link holds it: the digest of the key it resumes
    // under, which an identity account holds to the key it pinned.
    let (server, advertised) =
        this.server_connection_map
            .read()
            .get(&cid)
            .map_or((None, None), |conn| {
                let server = conn.resumes_under.map(|id| hex::encode(id.as_bytes()));
                (server, conn.vpn_list.clone())
            });
    let workspace_servers: Vec<u64> = advertised
        .iter()
        .flat_map(|list| list.entries.iter().map(|entry| entry.cid))
        .collect();
    let reading = current_reading().await;
    let cx = Context {
        store: &store,
        support: reading.support,
        held: reading.held,
        server: server.as_deref(),
        workspace_servers: &workspace_servers,
        advertised: advertised.as_ref(),
    };
    respond(cx, request).await
}

#[cfg(not(feature = "vpn"))]
async fn answer<T: IOInterface + Sync, R: Ratchet>(
    _this: &CitadelWorkspaceService<T, R>,
    request: InternalServiceRequest,
) -> InternalServiceResponse {
    let (cid, request_id) = ids(&request);
    failure(cid, request_id, VpnFailureReason::NotBuilt)
}

/// The greeting's `vpn` field: absent from a build without VPN.
#[cfg(feature = "vpn")]
pub(crate) async fn greeting_support() -> Option<VpnSupport> {
    Some(current_reading().await.support)
}

/// How long a status check waits for the helper to greet.
#[cfg(feature = "vpn")]
const HELPER_STATUS_DEADLINE: std::time::Duration = std::time::Duration::from_secs(2);

/// No tunnel runs on this agent yet, so none of its own holds the helper.
#[cfg(feature = "vpn")]
const OUR_TUNNEL_HOLDS_THE_HELPER: bool = false;

/// What the helper says now, asked off the event loop: its client blocks.
#[cfg(feature = "vpn")]
async fn current_reading() -> crate::kernel::vpn::support::Reading {
    use crate::kernel::vpn::support::{read, this_build, DeviceSource};
    use citadel_vpn_helper_client::HelperStatus;
    let device = this_build();
    if device == DeviceSource::None {
        return read(device, OUR_TUNNEL_HOLDS_THE_HELPER, || {
            HelperStatus::Missing
        });
    }
    let status = match crate::rt::spawn_blocking(helper_status).await {
        Ok(status) => status,
        Err(why) => {
            log::warn!(target: "citadel", "[VPN] the helper's status check did not finish: {why}");
            HelperStatus::Missing
        }
    };
    read(device, OUR_TUNNEL_HOLDS_THE_HELPER, || status)
}

#[cfg(all(feature = "vpn", unix))]
fn helper_status() -> citadel_vpn_helper_client::HelperStatus {
    match citadel_vpn_helper_client::socket_path() {
        Some(socket) => citadel_vpn_helper_client::status(socket, HELPER_STATUS_DEADLINE),
        None => citadel_vpn_helper_client::HelperStatus::Missing,
    }
}

/// No helper serves this platform yet (Windows is phase 2).
#[cfg(all(feature = "vpn", not(unix)))]
fn helper_status() -> citadel_vpn_helper_client::HelperStatus {
    citadel_vpn_helper_client::HelperStatus::Missing
}

#[cfg(not(feature = "vpn"))]
pub(crate) async fn greeting_support() -> Option<VpnSupport> {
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
