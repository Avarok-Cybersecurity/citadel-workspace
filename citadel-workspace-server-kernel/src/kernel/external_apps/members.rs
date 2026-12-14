//! A member's own connected apps: what they allowed, what is suspended now, and revoking.
//! Revoking deletes the grant record, which every token's use looks up, so nothing issued under
//! it works again.

use super::consent::Outcome;
use super::facts::member_facts;
use super::rules::effective_grants;
use super::Refusal;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::transaction::oauth_store::OAUTH_LOCK;
use citadel_identity::oauth::ReasonCode;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::external_apps_protocol::{
    ConnectedApp, ExternalAppAuditEntry, ExternalAppAuditEvent, ExternalAppsResponse,
};

pub async fn list_my_grants<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    user_id: &str,
) -> Outcome {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let registry = backend.oauth_registry().await?;
    let facts = member_facts(kernel, user_id).await?;
    let grants = backend
        .oauth_grants(user_id)
        .await?
        .into_iter()
        .map(|g| {
            let app = registry.get(&g.client_id);
            let effective = effective_grants(&g.consented, app, &facts);
            ConnectedApp {
                suspended: g.consented.difference(&effective).copied().collect(),
                app_name: app
                    .map(|a| a.draft.name.clone())
                    .unwrap_or_else(|| g.client_id.clone()),
                grant_id: g.grant_id,
                client_id: g.client_id,
                consented: g.consented,
                consent_origin: g.consent_origin,
                consented_at_s: g.consented_at_s,
                last_used_at_s: g.last_used_at_s,
            }
        })
        .collect();
    Ok(Ok(ExternalAppsResponse::MyGrants { grants }))
}

/// Deletes `user_id`'s grant matching `pick`, recording `by`; `None` when there is none.
pub(super) async fn revoke_grant<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    user_id: &str,
    by: &str,
    pick: impl Fn(&super::records::GrantRecord) -> bool,
    now_s: u64,
) -> Result<Option<String>, NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let _guard = OAUTH_LOCK.lock().await;
    let mut grants = backend.oauth_grants(user_id).await?;
    let Some(index) = grants.iter().position(pick) else {
        return Ok(None);
    };
    let removed = grants.remove(index);
    backend.save_oauth_grants(user_id, &grants).await?;
    backend
        .append_oauth_audit(ExternalAppAuditEntry {
            at_s: now_s,
            client_id: removed.client_id.clone(),
            event: ExternalAppAuditEvent::Revoked {
                user: user_id.to_string(),
                by: by.to_string(),
            },
        })
        .await?;
    Ok(Some(removed.client_id))
}

pub async fn revoke_my_grant<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    user_id: &str,
    grant_id: &str,
    now_s: u64,
) -> Outcome {
    match revoke_grant(kernel, user_id, user_id, |g| g.grant_id == grant_id, now_s).await? {
        Some(_) => Ok(Ok(ExternalAppsResponse::Revoked)),
        None => Ok(Err(Refusal::new(
            ReasonCode::InvalidRequest,
            "no such connected app",
        ))),
    }
}
