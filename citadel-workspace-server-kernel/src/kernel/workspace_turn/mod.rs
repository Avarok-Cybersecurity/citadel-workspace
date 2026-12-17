//! `WorkspaceTurn` requests: the workspace's own TURN servers (Workspace settings → Network).
//!
//! Managing them needs `ManageNetwork`; a member's agent asks for its relays with the same
//! eligibility as `GetIceServers` (a role that may send). Credentials go in sealed (`seal`) and
//! come out only as a member's relays (`grant`), which only an agent asks for and consumes.

pub mod grant;
#[cfg(test)]
mod grant_tests;
mod manage;
pub mod records;
pub mod rest_credential;
pub mod seal;

use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::ice_servers::may_have_ice_servers;
use crate::kernel::transaction::workspace_turn_store::WORKSPACE_TURN_LOCK;
use citadel_logging::warn;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::structs::Permission;
use citadel_workspace_types::workspace_turn::{WorkspaceTurnRequest as Req, WorkspaceTurnResponse};
use citadel_workspace_types::WorkspaceProtocolResponse;

pub(crate) const NEEDS_PERMISSION: &str =
    "Permission denied: managing TURN servers needs ManageNetwork";
pub(crate) const NO_KEY: &str = "this server has no key to keep TURN credentials with";
pub(crate) const NOT_FOR_YOUR_ROLE: &str = "relay servers are not available for your role";
pub(crate) const NONE_CONFIGURED: &str = "this workspace has no TURN servers of its own";

pub async fn process<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    actor: &str,
    request: &Req,
) -> Result<WorkspaceProtocolResponse, NetworkError> {
    let now_s = crate::kernel::external_apps::now_s()?;
    let answer = match request {
        Req::MemberRelays { tag } => member_relays(kernel, actor, *tag, now_s).await?,
        admin_request => {
            if !kernel
                .domain_operations
                .holds_workspace_permission(actor, Permission::ManageNetwork)
                .await?
            {
                refused(NEEDS_PERMISSION)
            } else {
                manage::process(kernel, actor, admin_request, now_s).await?
            }
        }
    };
    Ok(WorkspaceProtocolResponse::WorkspaceTurn(answer))
}

pub(crate) fn refused(reason: &str) -> WorkspaceTurnResponse {
    WorkspaceTurnResponse::Refused {
        reason: reason.to_string(),
    }
}

pub(crate) fn no_relays(tag: u64, reason: &str) -> WorkspaceTurnResponse {
    WorkspaceTurnResponse::Relays {
        tag,
        grant: None,
        reason: Some(reason.to_string()),
    }
}

/// A member's agent's relays: every enabled server, minted for `actor`.
async fn member_relays<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    actor: &str,
    tag: u64,
    now_s: u64,
) -> Result<WorkspaceTurnResponse, NetworkError> {
    let role = kernel
        .workspace_role_of(actor)
        .await
        .map_err(NetworkError::msg)?;
    if !may_have_ice_servers(role.as_ref()) {
        return Ok(no_relays(tag, NOT_FOR_YOUR_ROLE));
    }
    let Some(identity) = kernel.server_identity().clone() else {
        return Ok(no_relays(tag, NO_KEY));
    };
    let stored = kernel
        .domain_operations
        .backend_tx_manager
        .workspace_turn_servers()
        .await?;
    let enabled = stored.servers.iter().filter(|s| s.enabled);
    let (grant, failures) = grant::grant(identity.at_rest_key(), enabled, actor, now_s);
    report_unopened(&failures);
    Ok(match grant {
        Some(grant) => WorkspaceTurnResponse::Relays {
            tag,
            grant: Some(grant),
            reason: None,
        },
        None => no_relays(tag, NONE_CONFIGURED),
    })
}

/// Loud: an admin's server members cannot use. Names the server's id, never its host.
pub(crate) fn report_unopened(failures: &[String]) {
    for failure in failures {
        warn!(target: "citadel", "[WorkspaceTurn] left out of a grant: {failure}");
    }
}

/// Whether some enabled server asks that Citadel's TURN relays not be used; `GetIceServers` then
/// mints none.
pub async fn only_ours<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
) -> Result<bool, NetworkError> {
    let stored = kernel
        .domain_operations
        .backend_tx_manager
        .workspace_turn_servers()
        .await?;
    Ok(grant::only_ours(&stored.servers))
}

/// A member was removed or banned: every server holding a static pair is flagged, since that
/// member's agent may hold the pair until it is changed on the TURN server. A derived pair needs
/// nothing: it expires on its own.
pub async fn advise_rotation<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
) -> Result<(), NetworkError> {
    use citadel_workspace_types::workspace_turn::WorkspaceTurnCredentialKind::Static;
    let backend = &kernel.domain_operations.backend_tx_manager;
    let _guard = WORKSPACE_TURN_LOCK.lock().await;
    let mut stored = backend.workspace_turn_servers().await?;
    let mut changed = false;
    for server in stored.servers.iter_mut() {
        if server.credential_kind == Static && !server.rotate_advised {
            server.rotate_advised = true;
            changed = true;
        }
    }
    if changed {
        backend.save_workspace_turn_servers(&stored).await?;
    }
    Ok(())
}
