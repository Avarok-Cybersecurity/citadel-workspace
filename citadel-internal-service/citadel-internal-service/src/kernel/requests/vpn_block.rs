//! `GetVpnBlock` and `EndVpnBlock`: the kill switch's block for a page with no signed-in account,
//! which could otherwise neither see why nothing loads nor end it (docs/plans/vpn/24). They
//! name no account and no server, so no session gates them: any page this agent admits may ask.
//! Ending it takes a connection of the agent's own user. An account signed in here keeps its own block: [`VpnBlockFailureReason::InUseHere`].

use crate::kernel::requests::HandledRequestResult;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, VpnBlockFailure, VpnBlockFailureReason,
};
use citadel_sdk::prelude::Ratchet;
use uuid::Uuid;

pub async fn handle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Option<HandledRequestResult> {
    let (request_id, end) = match request {
        InternalServiceRequest::GetVpnBlock { request_id } => (request_id, false),
        InternalServiceRequest::EndVpnBlock { request_id } => (request_id, true),
        _ => unreachable!("dispatched by variant"),
    };
    let response = answer(this, request_id, end)
        .await
        .unwrap_or_else(|reason| {
            InternalServiceResponse::VpnBlockFailure(VpnBlockFailure {
                cid: 0,
                request_id: Some(request_id),
                reason,
                turn_off_command: turn_off_command(),
            })
        });
    Some(HandledRequestResult { response, uuid })
}

#[cfg(feature = "vpn")]
impl<T: IOInterface + Sync, R: Ratchet> CitadelWorkspaceService<T, R> {
    /// `checked`: whether whatever accepts this agent's connections admits only those of the
    /// agent's own user. Without that no connection ends a block: the helper sees the agent's
    /// user alone, and could not tell another person's page from this one's.
    pub fn with_connections_checked_for_their_user(mut self, checked: bool) -> Self {
        self.vpn_block.users_checked = checked;
        self
    }
}

#[cfg(feature = "vpn")]
fn turn_off_command() -> Option<String> {
    crate::kernel::vpn::respond::turn_off_command()
}

#[cfg(not(feature = "vpn"))]
fn turn_off_command() -> Option<String> {
    None
}

#[cfg(feature = "vpn")]
async fn answer<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    request_id: Uuid,
    end: bool,
) -> Result<InternalServiceResponse, VpnBlockFailureReason> {
    use crate::kernel::vpn::block;
    if end && !this.vpn_block.users_checked {
        return Err(VpnBlockFailureReason::UserNotChecked);
    }
    let (said, lasts) = match end {
        true => block::end(this).await?,
        false => (block::now(this).await?, None),
    };
    let answered = this.vpn_block.workspace_answered();
    Ok(InternalServiceResponse::VpnBlock(
        citadel_internal_service_types::VpnBlock {
            cid: 0,
            request_id: Some(request_id),
            blocked: said.blocked,
            workspace_answered: answered.filter(|_| said.blocked),
            ends_utc_ms: said.ends_utc_ms,
            turn_off_command: turn_off_command(),
            may_come_back: lasts == Some(crate::kernel::vpn::off::Lasts::WhileThisAgentRuns),
        },
    ))
}

#[cfg(not(feature = "vpn"))]
async fn answer<T: IOInterface + Sync, R: Ratchet>(
    _this: &CitadelWorkspaceService<T, R>,
    _request_id: Uuid,
    _end: bool,
) -> Result<InternalServiceResponse, VpnBlockFailureReason> {
    Err(VpnBlockFailureReason::NotBuilt)
}
