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
pub(crate) async fn answer<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    request: InternalServiceRequest,
) -> InternalServiceResponse {
    use crate::kernel::conversations::kv::HostKv;
    use crate::kernel::vpn::respond::{respond, Context};
    let (cid, request_id) = ids(&request);
    let store = HostKv::account(this.host_io(), cid);
    use crate::kernel::vpn::{drive, off};
    let people = crate::kernel::vpn::people::offering(this, cid).await;
    let (server, advertised) = this
        .server_connection_map
        .read()
        .get(&cid)
        .map(|conn| (drive::server_key(conn), conn.vpn_servers.clone()))
        .unwrap_or_default();
    let workspace_servers = advertised.cids();
    let mut reading = reading_now(this, cid).await;
    if crate::kernel::vpn::helper_approval::is_for(&request, reading) {
        use crate::kernel::vpn::helper_approval::{ask, outcome, Approval};
        let asked = ask().await;
        reading = reading_now(this, cid).await;
        if asked == Approval::Given {
            // Given to the person, whose every account and window showed "Allow…".
            crate::kernel::vpn::windows::tell_everyone(this).await;
        }
        if let Err(reason) = outcome(asked, reading.support) {
            return failure(cid, request_id, reason);
        }
    }
    // Before it is answered: a turn-off from before this request is not of what it asks for.
    let _stays_off = crate::kernel::vpn::ended::settle(this, cid, reading.ended).await;
    let turns_off = off::turns_it_off(this, cid, &request, reading.held).await;
    let turns_on = matches!(&request, InternalServiceRequest::SetVpnSettings { settings, .. } if settings.enabled);
    let cx = || Context {
        store: &store,
        support: reading.support,
        unfit: reading.unfit,
        held: reading.held,
        elsewhere: drive::holder(&this.vpn_tunnels).filter(|holder| *holder != cid),
        server: server.as_deref(),
        workspace_servers: &workspace_servers,
        people: &people,
        tunnel: drive::tunnel_status(this, cid),
        advertised: &advertised,
        // Turned on, it is saved over.
        unsaved: this.vpn_block.unsaved.of(cid).filter(|_| !turns_on),
        own_traffic: this.vpn_block.wishes.now(cid),
    };
    let answer = match &request {
        InternalServiceRequest::VpnAct { .. } => {
            let _alone = this.vpn_block.consenting.lock().await;
            let answer = respond(cx(), request.clone()).await;
            this.vpn_block.people.read(cid, &store).await;
            crate::kernel::vpn::person_news::hold_to_agreement(this, cid);
            answer
        }
        _ => respond(cx(), request.clone()).await,
    };
    if let InternalServiceRequest::SetVpnSettings { settings, .. } = &request {
        if off::refused(&answer) && turns_off {
            off::all_the_same(this, cid, &request, reading.held).await;
            return off::answer(cx(), cid, request_id, settings).await;
        }
        if !off::refused(&answer) {
            this.vpn_block.unsaved.forget(cid);
        }
    }
    drive::after(this, cid, &request, &answer, reading.held).await;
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
pub(crate) async fn greeting_support(
    tunnels: &crate::kernel::vpn::drive::Tunnels,
) -> Option<VpnSupport> {
    let ours = crate::kernel::vpn::drive::holder(tunnels).is_some();
    let socket = citadel_vpn_helper_client::socket_path().map(std::path::Path::to_path_buf);
    Some(
        super::vpn_helper::current_reading(ours, socket)
            .await
            .support,
    )
}

/// What the helper account `cid`'s tunnel would use says now.
#[cfg(feature = "vpn")]
pub(crate) async fn reading_now<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
) -> crate::kernel::vpn::support::Reading {
    use crate::kernel::vpn::{drive::holder, start::helper_socket};
    let ours = holder(&this.vpn_tunnels) == Some(cid);
    super::vpn_helper::current_reading(ours, helper_socket(this)).await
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
