//! `WorkspaceTurn` requests: the workspace's own TURN servers (Workspace settings → Network).
//!
//! Managing them needs `ManageNetwork`; a member's agent asks for its relays with the same
//! eligibility as `GetIceServers` (a role that may send). Credentials go in sealed (`seal`) and
//! come out only as a member's relays (`grant`), which only an agent asks for and consumes.

mod citadel_relays;
pub mod datagram_pair;
pub mod grant;
#[cfg(test)]
mod grant_tests;
mod manage;
pub mod records;
pub mod rest_credential;
pub mod seal;
mod web_transport;

use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::ice_servers::may_have_ice_servers;
use crate::kernel::transaction::workspace_turn_store::WORKSPACE_TURN_LOCK;
use citadel_logging::warn;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::structs::Permission;
use citadel_workspace_types::workspace_turn::{
    WorkspaceTurnRefusal as Refusal, WorkspaceTurnRequest as Req, WorkspaceTurnResponse,
};
use citadel_workspace_types::WorkspaceProtocolResponse;

pub(crate) const NEEDS_PERMISSION: &str =
    "Permission denied: managing TURN servers needs ManageNetwork";
pub(crate) const NO_KEY: &str = "this server has no key to keep TURN credentials with";
pub(crate) const NOT_FOR_YOUR_ROLE: &str = "relay servers are not available for your role";
pub(crate) const NONE_CONFIGURED: &str = "this workspace has no TURN servers of its own";
pub(crate) const INTERNAL: &str = "the server could not answer; try again";

/// A request that got no servers, and why.
pub(crate) type Failure = (Refusal, String);

/// Every request is answered with a `WorkspaceTurn` response, never a generic error: a client
/// waiting on its answer is told why. The server's own failures are logged and answered
/// `Internal`.
pub async fn process<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    actor: &str,
    request: &Req,
) -> Result<WorkspaceProtocolResponse, NetworkError> {
    let answer = answer(kernel, actor, request).await.unwrap_or_else(|err| {
        warn!(target: "citadel", "[WorkspaceTurn] {} failed: {err}", name(request));
        internal(request)
    });
    Ok(WorkspaceProtocolResponse::WorkspaceTurn(answer))
}

async fn answer<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    actor: &str,
    request: &Req,
) -> Result<WorkspaceTurnResponse, NetworkError> {
    let now_s = crate::kernel::external_apps::now_s()?;
    if let Req::MemberRelays { tag } = request {
        return member_relays(kernel, actor, *tag, now_s).await;
    }
    if let Req::WebTransportRoute { tag } = request {
        return web_transport::answer(kernel, actor, *tag).await;
    }
    if let Req::DatagramPair {
        tag,
        peer,
        nonce,
        relay_id,
    } = request
    {
        let request = datagram_pair::PairRequest {
            tag: *tag,
            peer,
            nonce,
            relay_id: relay_id.as_deref(),
        };
        return datagram_pair::answer(kernel, actor, request).await;
    }
    if let Req::CitadelRelays { tag } = request {
        return Ok(citadel_relays::relays_from(
            kernel.ice_servers_for(actor).await,
            *tag,
        ));
    }
    if !kernel
        .domain_operations
        .holds_workspace_permission(actor, Permission::ManageNetwork)
        .await?
    {
        return Ok(match request {
            Req::TestRelay { tag, .. } => {
                no_relays(*tag, (Refusal::Permission, NEEDS_PERMISSION.into()))
            }
            _ => refused((Refusal::Permission, NEEDS_PERMISSION.into())),
        });
    }
    manage::process(kernel, actor, request, now_s).await
}

/// The answer to `request` when the server itself failed: an agent's question keeps its tag.
pub(crate) fn internal(request: &Req) -> WorkspaceTurnResponse {
    let failure = (Refusal::Internal, INTERNAL.to_string());
    match request {
        Req::MemberRelays { tag } | Req::TestRelay { tag, .. } | Req::CitadelRelays { tag } => {
            no_relays(*tag, failure)
        }
        Req::WebTransportRoute { tag } => WorkspaceTurnResponse::WebTransportRoute {
            tag: *tag,
            route: None,
            reason: Some(failure.1),
        },
        Req::DatagramPair { tag, .. } => WorkspaceTurnResponse::DatagramPair {
            tag: *tag,
            grant: None,
            reason: Some(failure.1),
            refusal: Some(failure.0),
        },
        Req::List | Req::Add { .. } | Req::Update { .. } | Req::Delete { .. } => refused(failure),
    }
}

/// The request's name for the log: never a host, label or credential.
fn name(request: &Req) -> &'static str {
    match request {
        Req::List => "List",
        Req::Add { .. } => "Add",
        Req::Update { .. } => "Update",
        Req::Delete { .. } => "Delete",
        Req::MemberRelays { .. } => "MemberRelays",
        Req::TestRelay { .. } => "TestRelay",
        Req::WebTransportRoute { .. } => "WebTransportRoute",
        Req::CitadelRelays { .. } => "CitadelRelays",
        Req::DatagramPair { .. } => "DatagramPair",
    }
}

pub(crate) fn refused((refusal, reason): Failure) -> WorkspaceTurnResponse {
    WorkspaceTurnResponse::Refused { reason, refusal }
}

pub(crate) fn no_relays(tag: u64, (refusal, reason): Failure) -> WorkspaceTurnResponse {
    WorkspaceTurnResponse::Relays {
        tag,
        grant: None,
        reason: Some(reason),
        refusal: Some(refusal),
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
        return Ok(no_relays(
            tag,
            (Refusal::NotForYourRole, NOT_FOR_YOUR_ROLE.into()),
        ));
    }
    let Some(identity) = kernel.server_identity().clone() else {
        return Ok(no_relays(tag, (Refusal::NoKey, NO_KEY.into())));
    };
    let stored = kernel
        .domain_operations
        .backend_tx_manager
        .workspace_turn_servers()
        .await?;
    let enabled = stored.servers.iter().filter(|s| s.enabled);
    let citadel_relays = kernel.ice_server_source().is_some();
    let (grant, failures) = grant::grant(
        identity.at_rest_key(),
        enabled,
        actor,
        now_s,
        citadel_relays,
    );
    report_unopened(&failures);
    Ok(match grant {
        Some(grant) => WorkspaceTurnResponse::Relays {
            tag,
            grant: Some(grant),
            reason: None,
            refusal: None,
        },
        None => no_relays(tag, (Refusal::NoneConfigured, NONE_CONFIGURED.into())),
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

/// Whether the workspace has a TURN server of its own that is enabled: the one TURN the admin's
/// "Allow VPN through Citadel relays" can open on a self-hosted server with no Citadel relays.
pub async fn has_own<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
) -> Result<bool, NetworkError> {
    let stored = kernel
        .domain_operations
        .backend_tx_manager
        .workspace_turn_servers()
        .await?;
    Ok(stored.servers.iter().any(|s| s.enabled))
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
