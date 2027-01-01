//! The answer to `GetVpnSettings`, `SetVpnSettings` and `VpnAct` for a window the ownership gate
//! let through: the stored choices and consents, checked and saved, with this agent's support and
//! the tunnel's state. Turning VPN on needs a device: an agent without one refuses `enabled` and
//! says why. Pure but for the store it is handed.

use citadel_internal_service_types::vpn::{VpnFailureReason, VpnMyRecords, VpnState, VpnStatus};
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, VpnFailure, VpnSettings, VpnSupport, VpnView,
};
use citadel_sdk::vpn::citadel_vpn::RecordsOffer;
use citadel_vpn_helper_client::TURN_VPN_OFF;
use uuid::Uuid;

use super::act;
use super::address_seen::OwnTrafficNow;
use super::consents::{self, Consents};
use super::off::Lasts;
use super::reachable::reachable;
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
    /// What the workspace offers, as the agent accepted it.
    pub(crate) advertised: &'a super::workspace_servers::WorkspaceServers,
    /// The person turned the VPN off and that is not saved: how long it lasts.
    pub(crate) unsaved: Option<Lasts>,
    /// What is known of Citadel's own traffic.
    pub(crate) own_traffic: OwnTrafficNow,
}

impl Context<'_> {
    /// What server `cid` states of records now.
    pub(super) fn stated(&self, cid: u64) -> Option<RecordsOffer> {
        let people = self.people.iter().map(|person| (person.cid, person.states));
        let mut all = self.advertised.stated().chain(people);
        all.find_map(|(server, stated)| (server == cid).then_some(stated))
    }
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
        kept: None,
    });
    VpnStatus {
        state: tunnel.state,
        server: tunnel.server,
        resolvers: tunnel.resolvers,
        live: tunnel.live,
        blocking: tunnel.blocking,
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
    let kept = cx.tunnel.as_ref().and_then(|tunnel| tunnel.kept);
    VpnView {
        cid,
        request_id,
        settings: VpnSettings {
            enabled: settings.enabled && cx.unsaved.is_none(),
            ..settings
        },
        records: VpnMyRecords {
            choice: consents.records.choice,
            kept: kept.map(|kept| super::advertised::records(kept.records)),
            waiting: kept.is_some_and(|kept| kept.waiting),
        },
        status: status(cx),
        support: cx.support,
        offered: cx
            .advertised
            .rows(consents, cx.server)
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

#[cfg(test)]
#[path = "respond_records_tests.rs"]
mod records_tests;
