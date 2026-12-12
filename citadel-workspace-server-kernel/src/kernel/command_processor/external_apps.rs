//! `ExternalApps` requests (pq-oauth, contract §2.3 and §7), and the one path that carries a
//! connection's facts to them. Consent needs those facts; every other way into the kernel has
//! none, so a consent arriving that way is `stale_session`.

use super::async_process_command::process_command_with_user_and_cid;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::external_apps::{admin, consent, decide, members, now_ms, ConnectionFacts};
use crate::WorkspaceProtocolResponse;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::external_apps_protocol::ExternalAppsRequest as Req;
use citadel_workspace_types::{WorkspaceProtocolRequest, WorkspaceProtocolResponse as Response};

/// A request that arrived on a live connection, with that connection's facts.
pub(crate) async fn process_on_connection<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    command: &WorkspaceProtocolRequest,
    actor_user_id: &str,
    connection: ConnectionFacts,
) -> Result<Response, NetworkError> {
    match command {
        WorkspaceProtocolRequest::ExternalApps(request) => {
            process(kernel, actor_user_id, Some(connection), request).await
        }
        other => {
            process_command_with_user_and_cid(kernel, other, actor_user_id, Some(connection.cid))
                .await
        }
    }
}

pub(super) async fn process<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    actor: &str,
    connection: Option<ConnectionFacts>,
    request: &Req,
) -> Result<Response, NetworkError> {
    let now_ms = now_ms()?;
    let now_s = now_ms / 1000;
    let outcome = match request {
        Req::Describe { attempt } => {
            consent::describe(kernel, actor, connection, attempt, now_ms).await?
        }
        Req::Authorize { ticket, grants } => {
            decide::authorize(kernel, actor, connection, ticket, grants, now_s).await?
        }
        Req::Deny { ticket } => decide::deny(kernel, actor, connection, ticket, now_s).await?,
        Req::ListMyGrants => members::list_my_grants(kernel, actor).await?,
        Req::RevokeMyGrant { grant_id } => {
            members::revoke_my_grant(kernel, actor, grant_id, now_s).await?
        }
        admin_request => admin::process(kernel, actor, admin_request, now_s).await?,
    };
    Ok(match outcome {
        Ok(response) => WorkspaceProtocolResponse::ExternalApps(response),
        Err(refusal) => refusal.answer(),
    })
}
