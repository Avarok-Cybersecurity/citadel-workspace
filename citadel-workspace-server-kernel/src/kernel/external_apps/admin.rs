//! The registry, for holders of `ManageExternalApps` (D3; contract §7). An administrator cannot
//! cap an app above what they hold themselves.

use super::consent::Outcome;
use super::members::revoke_grant;
use super::registration::{check_draft, permissions_behind, MAX_DISABLE_REASON_BYTES};
use super::{fresh_handle, Refusal};
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::transaction::oauth_store::OAUTH_LOCK;
use citadel_identity::oauth::HandleKind;
use citadel_identity::oauth::ReasonCode;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::external_apps::{
    ExternalAppDraft, ExternalAppRegistration, ExternalAppStatus,
};
use citadel_workspace_types::external_apps_protocol::{
    ExternalAppAuditEntry, ExternalAppAuditEvent, ExternalAppsRequest as Req,
    ExternalAppsResponse as Res,
};
use citadel_workspace_types::structs::Permission;

fn refused(detail: impl Into<String>) -> Outcome {
    Ok(Err(Refusal::new(ReasonCode::InvalidRequest, detail)))
}

/// Whether `actor` may manage apps, and may cap one at `draft`.
async fn may_write<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    actor: &str,
    draft: &ExternalAppDraft,
) -> Result<Result<(), String>, NetworkError> {
    if let Err(e) = check_draft(draft) {
        return Ok(Err(e));
    }
    let behind = permissions_behind(&draft.max_grants);
    Ok(kernel
        .domain_operations
        .ensure_may_grant_permissions(actor, &behind)
        .await
        .map_err(|e| e.to_string()))
}

pub async fn process<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    actor: &str,
    request: &Req,
    now_s: u64,
) -> Outcome {
    let ops = &kernel.domain_operations;
    if !ops
        .holds_workspace_permission(actor, Permission::ManageExternalApps)
        .await?
    {
        return Ok(Err(Refusal::new(
            ReasonCode::AccessDenied,
            "managing outside apps needs ManageExternalApps",
        )));
    }
    let backend = &ops.backend_tx_manager;
    let audit = |client_id: &str, event| ExternalAppAuditEntry {
        at_s: now_s,
        client_id: client_id.to_string(),
        event,
    };
    match request {
        Req::List => Ok(Ok(Res::Apps {
            apps: backend.oauth_registry().await?.into_values().collect(),
        })),
        Req::Audit => Ok(Ok(Res::AuditLog {
            entries: backend.oauth_audit().await?,
        })),
        Req::Register { draft } => {
            if let Err(e) = may_write(kernel, actor, draft).await? {
                return refused(e);
            }
            let client_id = fresh_handle(HandleKind::ClientId)?;
            let app = ExternalAppRegistration {
                client_id: client_id.clone(),
                draft: (**draft).clone(),
                status: ExternalAppStatus::Active,
                created_by: actor.to_string(),
                created_at_s: now_s,
                updated_by: actor.to_string(),
                updated_at_s: now_s,
            };
            let _guard = OAUTH_LOCK.lock().await;
            let mut registry = backend.oauth_registry().await?;
            registry.insert(client_id.clone(), app.clone());
            backend.save_oauth_registry(&registry).await?;
            backend
                .append_oauth_audit(audit(
                    &client_id,
                    ExternalAppAuditEvent::Registered { by: actor.into() },
                ))
                .await?;
            Ok(Ok(Res::Registered { app: Box::new(app) }))
        }
        Req::Update { client_id, draft } => {
            if let Err(e) = may_write(kernel, actor, draft).await? {
                return refused(e);
            }
            let _guard = OAUTH_LOCK.lock().await;
            let mut registry = backend.oauth_registry().await?;
            let Some(app) = registry.get_mut(client_id) else {
                return refused("no such app");
            };
            app.draft = (**draft).clone();
            app.updated_by = actor.to_string();
            app.updated_at_s = now_s;
            let app = app.clone();
            backend.save_oauth_registry(&registry).await?;
            backend
                .append_oauth_audit(audit(
                    client_id,
                    ExternalAppAuditEvent::Updated { by: actor.into() },
                ))
                .await?;
            Ok(Ok(Res::Updated { app: Box::new(app) }))
        }
        Req::SetDisabled {
            client_id,
            disabled,
            reason,
        } => {
            if reason.len() > MAX_DISABLE_REASON_BYTES {
                return refused(format!(
                    "a reason of at most {MAX_DISABLE_REASON_BYTES} bytes"
                ));
            }
            let _guard = OAUTH_LOCK.lock().await;
            let mut registry = backend.oauth_registry().await?;
            let Some(app) = registry.get_mut(client_id) else {
                return refused("no such app");
            };
            app.status = match disabled {
                true => ExternalAppStatus::Disabled {
                    by: actor.into(),
                    at_s: now_s,
                    reason: reason.clone(),
                },
                false => ExternalAppStatus::Active,
            };
            app.updated_by = actor.to_string();
            app.updated_at_s = now_s;
            let app = app.clone();
            backend.save_oauth_registry(&registry).await?;
            let event = ExternalAppAuditEvent::Disabled {
                by: actor.into(),
                disabled: *disabled,
            };
            backend.append_oauth_audit(audit(client_id, event)).await?;
            Ok(Ok(Res::Updated { app: Box::new(app) }))
        }
        Req::Delete { client_id } => {
            let _guard = OAUTH_LOCK.lock().await;
            let mut registry = backend.oauth_registry().await?;
            if registry.remove(client_id).is_none() {
                return refused("no such app");
            }
            backend.save_oauth_registry(&registry).await?;
            backend
                .append_oauth_audit(audit(
                    client_id,
                    ExternalAppAuditEvent::Deleted { by: actor.into() },
                ))
                .await?;
            Ok(Ok(Res::Deleted))
        }
        Req::RevokeMemberGrant { user_id, client_id } => {
            match revoke_grant(kernel, user_id, actor, |g| &g.client_id == client_id, now_s).await?
            {
                Some(_) => Ok(Ok(Res::Revoked)),
                None => refused("that member has not connected that app"),
            }
        }
        _ => refused("not an administrator's request"),
    }
}
