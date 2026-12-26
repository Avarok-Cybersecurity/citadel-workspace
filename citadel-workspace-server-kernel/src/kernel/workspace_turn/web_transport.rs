//! `WebTransportRoute`: the relay a member's agent may measure WebTransport through, as the host
//! chooses it. Any member may ask (every member connects, guests included); a removed account or
//! a non-member is told no. A kernel whose host has no relay source answers that it has none.

use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::ice_servers::{IceServerMember, IceServerSourceHandle};
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::roles::RoleDefinition;
use citadel_workspace_types::workspace_turn::WorkspaceTurnResponse;

pub(crate) const NOT_A_MEMBER: &str = "WebTransport routes are for members of this workspace";
pub(crate) const NO_SOURCE: &str = "this workspace server has no relays to offer";
pub(crate) const NONE_NOW: &str = "no relay offers WebTransport now";

pub(crate) async fn answer<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    actor: &str,
    tag: u64,
) -> Result<WorkspaceTurnResponse, NetworkError> {
    let role = kernel
        .workspace_role_of(actor)
        .await
        .map_err(NetworkError::msg)?;
    Ok(route_for(kernel.ice_server_source(), role.as_ref(), actor, tag).await)
}

/// The answer once the actor's role is known.
pub(crate) async fn route_for(
    source: &IceServerSourceHandle,
    role: Option<&RoleDefinition>,
    actor: &str,
    tag: u64,
) -> WorkspaceTurnResponse {
    let none = |reason: &str| WorkspaceTurnResponse::WebTransportRoute {
        tag,
        route: None,
        reason: Some(reason.to_string()),
    };
    if role.is_none() {
        return none(NOT_A_MEMBER);
    }
    let Some(source) = source else {
        return none(NO_SOURCE);
    };
    let member = IceServerMember {
        user_id: actor.to_string(),
    };
    match source.web_transport_route(&member).await {
        Some(route) => WorkspaceTurnResponse::WebTransportRoute {
            tag,
            route: Some(route),
            reason: None,
        },
        None => none(NONE_NOW),
    }
}
