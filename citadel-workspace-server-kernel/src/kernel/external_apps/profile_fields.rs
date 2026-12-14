//! What userinfo shows for each effective grant (formats §1), and nothing for any other. Members
//! and the tree are read through the kernel's own requests as the member, so an app sees exactly
//! what the member would, filtered by the same code.

use super::facts::display_name;
use super::issue::identity_fingerprint;
use super::issue::wire_grants;
use super::resource::Live;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::command_processor::async_process_command::process_command_with_user;
use crate::kernel::profile_update::AVATAR_KEY;
use crate::WORKSPACE_ROOT_ID;
use citadel_identity::oauth::{MemberInfo, NodeInfo, UserinfoResponse, WorkspaceInfo};
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::external_apps::ExternalGrant;
use citadel_workspace_types::structs::MetadataValue;
use citadel_workspace_types::{
    WorkspaceProtocolRequest as Request, WorkspaceProtocolResponse as Response,
};
use serde_json::Value;

/// The pairwise subject for `live`'s member and app (formats §7).
pub fn subject_of<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    live: &Live,
) -> Result<String, NetworkError> {
    kernel
        .server_identity()
        .as_ref()
        .ok_or_else(|| NetworkError::msg("pq-oauth needs this server's identity configured"))?
        .key()
        .pairwise_subject(&live.user_id, &live.client_id)
        .ok_or_else(|| NetworkError::msg("a user or client id too long for a subject"))
}

async fn as_member<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    user_id: &str,
    request: Request,
) -> Result<Response, NetworkError> {
    process_command_with_user(kernel, &request, user_id).await
}

/// The `data:` URL of a stored avatar: WebP, or PNG where the browser could not encode WebP.
fn picture_url(avatar: &str) -> Option<String> {
    let mime = match avatar.get(..5)? {
        "UklGR" => "image/webp",
        "iVBOR" => "image/png",
        _ => return None,
    };
    Some(format!("data:{mime};base64,{avatar}"))
}

pub async fn fields_for<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    live: &Live,
    now_s: u64,
) -> Result<Value, NetworkError> {
    let (issuer, _) = super::consent::issuer_of(kernel)?;
    let has = |g: ExternalGrant| live.effective.contains(&g);
    let backend = &kernel.domain_operations.backend_tx_manager;
    let user = backend
        .get_user(&live.user_id)
        .await?
        .ok_or_else(|| NetworkError::msg("a live grant's member has no record"))?;
    let mut out = UserinfoResponse {
        sub: subject_of(kernel, live)?,
        iss: issuer.clone(),
        aud: live.client_id.clone(),
        grants: wire_grants(&live.effective),
        ..UserinfoResponse::default()
    };
    if has(ExternalGrant::Profile) {
        out.name = display_name(kernel, &live.user_id).await?;
        out.preferred_username = Some(live.user_id.clone());
    }
    if has(ExternalGrant::ProfilePicture) {
        if let Some(MetadataValue::String(avatar)) = user.metadata.get(AVATAR_KEY) {
            out.picture = picture_url(avatar);
        }
    }
    if has(ExternalGrant::Workspace) {
        let name = backend
            .get_workspace(WORKSPACE_ROOT_ID)
            .await?
            .map(|w| w.name)
            .ok_or_else(|| NetworkError::msg("the workspace is not initialised"))?;
        let role = user.workspace_roles.get(WORKSPACE_ROOT_ID).cloned();
        let role = role.ok_or_else(|| NetworkError::msg("a live member holds no role"))?;
        out.workspace = Some(WorkspaceInfo {
            name,
            canonical_domain: issuer,
            role,
        });
    }
    if has(ExternalGrant::Identity) {
        out.citadel_idfp = identity_fingerprint(kernel, &live.user_id, now_s).await?;
    }
    if has(ExternalGrant::MembersRead) {
        let request = Request::ListMembers { domain_id: None };
        if let Response::Members { members, .. } = as_member(kernel, &live.user_id, request).await?
        {
            out.members = Some(
                members
                    .into_iter()
                    .map(|m| MemberInfo {
                        preferred_username: m.id,
                        name: m.name,
                    })
                    .collect(),
            );
        }
    }
    if has(ExternalGrant::TreeRead) {
        let request = Request::ListNodes {
            parent_id: None,
            depth: None,
            entity_types: None,
        };
        if let Response::Nodes(nodes) = as_member(kernel, &live.user_id, request).await? {
            out.tree = Some(
                nodes
                    .into_iter()
                    .map(|n| NodeInfo {
                        id: n.id,
                        parent_id: n.parent_id,
                        name: n.name,
                    })
                    .collect(),
            );
        }
    }
    serde_json::to_value(out).map_err(|e| NetworkError::msg(e.to_string()))
}
