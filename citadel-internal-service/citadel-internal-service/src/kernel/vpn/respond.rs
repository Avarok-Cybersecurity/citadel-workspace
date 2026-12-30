//! The answer to `GetVpnSettings`, `SetVpnSettings` and `VpnAct` for a window the ownership gate
//! let through: the stored choices and consents, checked and saved, with this agent's support and
//! the tunnel's state. Turning VPN on needs a device: an agent without one refuses `enabled` and
//! says why. Pure but for the store it is handed.

use citadel_internal_service_types::vpn::{
    VpnFailureReason, VpnMyRecords, VpnRecordsChoice, VpnServerChoice, VpnState, VpnStatus,
};
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, VpnFailure, VpnSettings, VpnSupport, VpnView,
};
use citadel_vpn_helper_client::TURN_VPN_OFF;
use uuid::Uuid;

use super::act;
use super::address_seen::OwnTrafficNow;
use super::consents::{self, Consents};
use super::off::Lasts;
use super::store::{self, StoreError};
use super::support::cannot_enable;
use super::tunnel::ask::TunnelStatus;
use crate::kernel::conversations::kv::ConversationKv;

/// What the answer is made from besides the request.
pub(crate) struct Context<'a> {
    pub(crate) store: &'a dyn ConversationKv,
    pub(crate) support: VpnSupport,
    /// Why this system cannot run a tunnel.
    pub(crate) unfit: Option<VpnFailureReason>,
    /// A kill-switch hold left by a tunnel that ended blocks the internet now.
    pub(crate) held: bool,
    /// The other account of this agent whose tunnel has the helper now.
    pub(crate) elsewhere: Option<u64>,
    /// The workspace server's identity as the agent holds it; `None` when it holds none.
    pub(crate) server: Option<&'a str>,
    /// The VPN servers this session's workspace offers it now.
    pub(crate) workspace_servers: &'a [u64],
    /// The people who offer this session their computer's line now.
    pub(crate) people: &'a [super::people::PersonOffer],
    /// The account's tunnel, when one runs.
    pub(crate) tunnel: Option<TunnelStatus>,
    /// The workspace server's signed list those come from, as the agent accepted it.
    pub(crate) advertised: Option<&'a citadel_sdk::vpn::citadel_vpn::AdvertisedList>,
    /// The person turned the VPN off and that is not saved: how long it lasts.
    pub(crate) unsaved: Option<Lasts>,
    /// What is known of Citadel's own traffic.
    pub(crate) own_traffic: OwnTrafficNow,
}

/// The tunnel's status; with none running, off, or blocked by a hold a tunnel left.
fn status(cx: &Context<'_>) -> VpnStatus {
    let tunnel = cx.tunnel.clone().unwrap_or(TunnelStatus {
        state: match cx.held {
            true => VpnState::Blocked,
            false => VpnState::Off,
        },
        server: None,
        resolvers: Vec::new(),
        live: None,
        blocking: Some(cx.held),
    });
    VpnStatus {
        state: tunnel.state,
        server: tunnel.server,
        resolvers: tunnel.resolvers,
        live: tunnel.live,
        blocking: tunnel.blocking,
    }
}

/// Whether the chosen server can be used now: a workspace's must be offered and agreed to.
/// Automatic picks among the workspace's servers, so it needs the agreement too, and one of them
/// shown when it was given: a save no tunnel could ever act on is refused, never kept.
fn reachable(
    cx: &Context<'_>,
    settings: &VpnSettings,
    consents: &Consents,
) -> Result<(), VpnFailureReason> {
    let agreed = cx
        .server
        .is_some_and(|server| consents.workspace_for(server).is_some());
    let all_new = cx.server.is_some_and(|server| {
        cx.workspace_servers
            .iter()
            .all(|cid| consents.new_since_agreed(server, *cid))
    });
    match settings.server {
        VpnServerChoice::Automatic if cx.workspace_servers.is_empty() => {
            Err(VpnFailureReason::NotOffered)
        }
        VpnServerChoice::Automatic if !agreed => Err(VpnFailureReason::NoConsent),
        VpnServerChoice::Automatic if all_new => Err(VpnFailureReason::NotOffered),
        VpnServerChoice::WorkspaceServer { cid } if !cx.workspace_servers.contains(&cid) => {
            Err(VpnFailureReason::NotOffered)
        }
        VpnServerChoice::WorkspaceServer { .. } if !agreed => Err(VpnFailureReason::NoConsent),
        // One not connected now is reached first, and held to the agreement then.
        VpnServerChoice::Person { cid }
            if cx
                .people
                .iter()
                .any(|p| p.cid == cid && !consents.covers(cid, &p.terms)) =>
        {
            Err(VpnFailureReason::NoConsent)
        }
        _ => Ok(()),
    }
}

pub(crate) async fn respond(
    cx: Context<'_>,
    request: InternalServiceRequest,
) -> InternalServiceResponse {
    let (request_id, cid) = match &request {
        InternalServiceRequest::GetVpnSettings { request_id, cid }
        | InternalServiceRequest::SetVpnSettings {
            request_id, cid, ..
        }
        | InternalServiceRequest::VpnAct {
            request_id, cid, ..
        } => (*request_id, *cid),
        _ => unreachable!("dispatched by variant"),
    };
    match settle(&cx, request).await {
        Ok((settings, consents)) => InternalServiceResponse::VpnSettings(view(
            &cx,
            cid,
            Some(request_id),
            settings,
            &consents,
        )),
        Err(StoreError::Refused(reason)) => failure(cid, request_id, reason),
        Err(StoreError::Io(why)) => {
            log::warn!(target: "citadel", "VPN settings for {cid}: {why}");
            failure(cid, request_id, VpnFailureReason::Unavailable)
        }
    }
}

async fn settle(
    cx: &Context<'_>,
    request: InternalServiceRequest,
) -> Result<(VpnSettings, Consents), StoreError> {
    let consents = consents::load(cx.store).await?;
    match request {
        InternalServiceRequest::SetVpnSettings { settings, .. } => {
            if settings.enabled {
                if let Some(cid) = cx.elsewhere {
                    return Err(StoreError::Refused(VpnFailureReason::OnElsewhere { cid }));
                }
                if let Some(reason) = cannot_enable(cx.support).or(cx.unfit) {
                    return Err(StoreError::Refused(reason));
                }
                reachable(cx, &settings, &consents).map_err(StoreError::Refused)?;
            }
            let saved = store::save(cx.store, &settings, &consents).await?;
            Ok((saved, consents))
        }
        InternalServiceRequest::VpnAct { action, .. } => {
            let consents = act::apply(cx, consents, action).await?;
            Ok((store::load(cx.store).await?, consents))
        }
        _ => Ok((store::load(cx.store).await?, consents)),
    }
}

pub(super) fn view(
    cx: &Context<'_>,
    cid: u64,
    request_id: Option<Uuid>,
    settings: VpnSettings,
    consents: &Consents,
) -> VpnView {
    let own_traffic = cx.own_traffic.view(&settings);
    VpnView {
        cid,
        request_id,
        settings: VpnSettings {
            enabled: settings.enabled && cx.unsaved.is_none(),
            ..settings
        },
        records: VpnMyRecords {
            choice: VpnRecordsChoice::ServerSetting,
            kept: None,
            waiting: false,
        },
        status: status(cx),
        support: cx.support,
        offered: cx
            .advertised
            .map(|list| super::advertised::offered(list, consents, cx.server))
            .unwrap_or_default()
            .into_iter()
            .chain(super::people::rows(cx.people, consents))
            .collect(),
        workspace_agreed: cx
            .server
            .is_some_and(|server| consents.workspace_for(server).is_some()),
        families: None,
        turn_off_command: turn_off_command(),
        may_come_back: cx.unsaved == Some(Lasts::WhileThisAgentRuns),
        own_traffic: Some(own_traffic),
    }
}

/// The command that turns the VPN off without a page, where the agent's package puts it on the PATH.
pub(crate) fn turn_off_command() -> Option<String> {
    cfg!(target_os = "linux").then(|| TURN_VPN_OFF.to_owned())
}

/// The view a `VpnNotification` carries: what the account chose now, answering no request.
pub(crate) async fn current(cx: Context<'_>, cid: u64) -> Result<VpnView, StoreError> {
    let consents = consents::load(cx.store).await?;
    let settings = store::load(cx.store).await?;
    Ok(view(&cx, cid, None, settings, &consents))
}

pub(crate) fn failure(
    cid: u64,
    request_id: Uuid,
    reason: VpnFailureReason,
) -> InternalServiceResponse {
    InternalServiceResponse::VpnSettingsFailure(VpnFailure {
        cid,
        request_id: Some(request_id),
        reason,
    })
}

#[cfg(test)]
#[path = "respond_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "respond_test_support.rs"]
mod test_support;

#[cfg(test)]
#[path = "respond_off_tests.rs"]
mod off_tests;

#[cfg(test)]
#[path = "respond_reach_tests.rs"]
mod reach_tests;

#[cfg(test)]
#[path = "respond_people_tests.rs"]
mod people_tests;
