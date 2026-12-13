//! `Authorize` and `Deny` (contract §2.3): on the ticket's own connection only, single use.

use super::consent::{issuer_of, stale, Outcome};
use super::facts::member_facts;
use super::records::{BoundConnection, GrantRecord, HandleRecord, StoredAuthorize};
use super::rules::granted_at_consent;
use super::{fresh_handle, ConnectionFacts, Refusal};
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::transaction::oauth_store::OAUTH_LOCK;
use citadel_identity::oauth::ReasonCode;
use citadel_identity::oauth::{handle_digest, HandleKind, CODE_TTL_S};
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::external_apps::ExternalGrant;
use citadel_workspace_types::external_apps_protocol::{
    ExternalAppAuditEntry, ExternalAppAuditEvent, ExternalAppsResponse,
};
use std::collections::BTreeSet;

struct Ticket {
    request: StoredAuthorize,
    auth_time_s: u64,
}

/// Burns `ticket` and returns it, if it is live and bound to `user_id` on `connection`.
async fn take_ticket<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    user_id: &str,
    connection: Option<ConnectionFacts>,
    ticket: &str,
    now_s: u64,
) -> Result<Result<Ticket, Refusal>, NetworkError> {
    let Some(connection) = connection else {
        return Ok(Err(stale()));
    };
    let backend = &kernel.domain_operations.backend_tx_manager;
    let digest = handle_digest(ticket);
    let _guard = OAUTH_LOCK.lock().await;
    let Some(record) = backend.oauth_handle(&digest).await? else {
        return Ok(Err(stale()));
    };
    let HandleRecord::Ticket {
        request,
        user_id: bound_user,
        connection: bound,
        auth_time_s,
        expires_at_s,
    } = record
    else {
        return Ok(Err(stale()));
    };
    backend.delete_oauth_handle(&digest).await?;
    let here = BoundConnection {
        cid: connection.cid,
        generation: connection.generation,
    };
    if bound_user != user_id || bound != here {
        return Ok(Err(stale()));
    }
    if now_s >= expires_at_s {
        return Ok(Err(Refusal::new(
            ReasonCode::AttemptExpired,
            "this sign-in took too long; start again",
        )));
    }
    Ok(Ok(Ticket {
        request,
        auth_time_s,
    }))
}

/// `Authorize { ticket, grants }`: the switched-on subset, never wider than effective now.
pub async fn authorize<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    user_id: &str,
    connection: Option<ConnectionFacts>,
    ticket: &str,
    chosen: &BTreeSet<ExternalGrant>,
    now_s: u64,
) -> Outcome {
    let Ticket {
        request,
        auth_time_s,
    } = match take_ticket(kernel, user_id, connection, ticket, now_s).await? {
        Ok(ticket) => ticket,
        Err(refusal) => return Ok(Err(refusal)),
    };
    let backend = &kernel.domain_operations.backend_tx_manager;
    let registry = backend.oauth_registry().await?;
    let app = registry.get(&request.client_id);
    if let Err(refusal) = super::attempt::check_target(app, &request) {
        return Ok(Err(refusal));
    }
    let Some(app) = app else {
        return Ok(Err(Refusal::new(
            ReasonCode::UnknownClient,
            "no such app is registered here",
        )));
    };
    let facts = member_facts(kernel, user_id).await?;
    let granted = granted_at_consent(chosen, &request.grants, app, &facts);
    if granted.is_empty() {
        return Ok(Err(Refusal::new(
            ReasonCode::AccessDenied,
            "nothing you can allow is switched on",
        )));
    }
    let origin = request
        .return_origin()
        .ok_or_else(|| NetworkError::msg("a stored attempt without a return origin"))?;
    let (issuer, _) = issuer_of(kernel)?;
    let code = fresh_handle(HandleKind::Code)?;
    let _guard = OAUTH_LOCK.lock().await;
    let mut grants = backend.oauth_grants(user_id).await?;
    let (grant_id, epoch) = match grants.iter_mut().find(|g| g.client_id == app.client_id) {
        Some(existing) => {
            existing.consented = granted.clone();
            existing.consented_at_s = now_s;
            existing.consent_origin = origin.clone();
            existing.auth_time_s = auth_time_s;
            (existing.grant_id.clone(), existing.epoch)
        }
        None => {
            let grant_id = uuid::Uuid::new_v4().to_string();
            grants.push(GrantRecord {
                grant_id: grant_id.clone(),
                client_id: app.client_id.clone(),
                consented: granted.clone(),
                consented_at_s: now_s,
                consent_origin: origin.clone(),
                auth_time_s,
                last_used_at_s: None,
                epoch: 0,
            });
            (grant_id, 0)
        }
    };
    backend.save_oauth_grants(user_id, &grants).await?;
    let record = HandleRecord::Code {
        client_id: app.client_id.clone(),
        user_id: user_id.to_string(),
        grant_id,
        epoch,
        code_challenge: request.code_challenge.clone(),
        nonce: request.nonce.clone(),
        auth_time_s,
        expires_at_s: now_s + CODE_TTL_S,
        failures: 0,
    };
    backend
        .put_oauth_handle(&handle_digest(&code), &record)
        .await?;
    backend
        .append_oauth_audit(ExternalAppAuditEntry {
            at_s: now_s,
            client_id: app.client_id.clone(),
            event: ExternalAppAuditEvent::Consented {
                user: user_id.to_string(),
                grants: granted,
                origin,
            },
        })
        .await?;
    Ok(Ok(ExternalAppsResponse::Authorized { code, iss: issuer }))
}

/// `Deny { ticket }`: burns the ticket and records the refusal.
pub async fn deny<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    user_id: &str,
    connection: Option<ConnectionFacts>,
    ticket: &str,
    now_s: u64,
) -> Outcome {
    let Ticket { request, .. } =
        match take_ticket(kernel, user_id, connection, ticket, now_s).await? {
            Ok(ticket) => ticket,
            Err(refusal) => return Ok(Err(refusal)),
        };
    let backend = &kernel.domain_operations.backend_tx_manager;
    let _guard = OAUTH_LOCK.lock().await;
    backend
        .append_oauth_audit(ExternalAppAuditEntry {
            at_s: now_s,
            client_id: request.client_id,
            event: ExternalAppAuditEvent::Denied {
                user: user_id.to_string(),
            },
        })
        .await?;
    Ok(Ok(ExternalAppsResponse::Denied))
}
