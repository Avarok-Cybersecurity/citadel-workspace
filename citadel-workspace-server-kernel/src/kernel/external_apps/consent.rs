//! The pop-up's consent (contract §2.3): an existing session can approve nothing.
//!
//! `Describe` consumes the attempt and is accepted only on a connection whose ConnectSuccess came
//! after the attempt was opened; the ticket it mints is bound to that connection (CID and
//! generation) and member. `Authorize` and `Deny` are accepted only on that same connection.
//! A request reaching the kernel with no connection facts consents to nothing.

use super::attempt::check_target;
use super::facts::{display_name, member_facts};
use super::records::{BoundConnection, HandleRecord, StoredAuthorize};
use super::rules::offers;
use super::{fresh_handle, ConnectionFacts, Refusal};
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::transaction::oauth_store::OAUTH_LOCK;
use crate::WORKSPACE_ROOT_ID;
use citadel_identity::fingerprint;
use citadel_identity::oauth::ReasonCode;
use citadel_identity::oauth::{handle_digest, HandleKind, CONSENT_TTL_S};
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::external_apps_protocol::{ConsentView, ExternalAppsResponse};
use citadel_workspace_types::structs::Permission;

pub type Outcome = Result<Result<ExternalAppsResponse, Refusal>, NetworkError>;

pub(super) fn stale() -> Refusal {
    Refusal::new(
        ReasonCode::StaleSession,
        "sign in again in this window to continue",
    )
}

/// This server's issuer and key fingerprint; pq-oauth needs a configured server identity.
pub(super) fn issuer_of<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
) -> Result<(String, String), NetworkError> {
    let identity = kernel
        .server_identity()
        .as_ref()
        .ok_or_else(|| NetworkError::msg("pq-oauth needs this server's identity configured"))?;
    Ok((
        identity.plan().canonical.as_str().to_string(),
        fingerprint(identity.key().public_key()),
    ))
}

/// `Describe { attempt }` from `user_id` on `connection`.
pub async fn describe<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    user_id: &str,
    connection: Option<ConnectionFacts>,
    attempt: &str,
    now_ms: u64,
) -> Outcome {
    let Some(connection) = connection else {
        return Ok(Err(stale()));
    };
    let backend = &kernel.domain_operations.backend_tx_manager;
    let digest = handle_digest(attempt);
    let (request, created_at_ms, expires_at_s) = {
        let _guard = OAUTH_LOCK.lock().await;
        let Some(record) = backend.oauth_handle(&digest).await? else {
            return Ok(Err(Refusal::new(
                ReasonCode::AttemptUnknown,
                "this sign-in was not opened here",
            )));
        };
        backend.delete_oauth_handle(&digest).await?;
        match record {
            HandleRecord::Attempt {
                request,
                created_at_ms,
                expires_at_s,
            } => (request, created_at_ms, expires_at_s),
            _ => {
                return Ok(Err(Refusal::new(
                    ReasonCode::AttemptUnknown,
                    "this sign-in was not opened here",
                )))
            }
        }
    };
    if now_ms / 1000 >= expires_at_s {
        return Ok(Err(Refusal::new(
            ReasonCode::AttemptExpired,
            "this sign-in took too long; start again",
        )));
    }
    if connection.connected_at_ms <= created_at_ms {
        return Ok(Err(stale()));
    }
    let registry = backend.oauth_registry().await?;
    let app = registry.get(&request.client_id);
    if let Err(refusal) = check_target(app, &request) {
        return Ok(Err(refusal));
    }
    let Some(app) = app else {
        return Ok(Err(Refusal::new(
            ReasonCode::UnknownClient,
            "no such app is registered here",
        )));
    };
    let facts = member_facts(kernel, user_id).await?;
    if !facts.live || !facts.held.contains(&Permission::UseExternalApps) {
        return Ok(Err(Refusal::new(
            ReasonCode::UseNotPermitted,
            "your role in this workspace does not allow signing in to outside apps",
        )));
    }
    let (issuer, key_fingerprint) = issuer_of(kernel)?;
    let ticket = fresh_handle(HandleKind::Ticket)?;
    let view = consent_view(
        kernel,
        &ticket,
        app,
        &request,
        &facts,
        user_id,
        issuer,
        key_fingerprint,
    )
    .await?;
    let record = HandleRecord::Ticket {
        request,
        user_id: user_id.to_string(),
        connection: BoundConnection {
            cid: connection.cid,
            generation: connection.generation,
        },
        auth_time_s: connection.connected_at_ms / 1000,
        expires_at_s: now_ms / 1000 + CONSENT_TTL_S,
    };
    let _guard = OAUTH_LOCK.lock().await;
    backend
        .put_oauth_handle(&handle_digest(&ticket), &record)
        .await?;
    Ok(Ok(ExternalAppsResponse::Described {
        view: Box::new(view),
    }))
}

#[allow(clippy::too_many_arguments)]
async fn consent_view<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    ticket: &str,
    app: &citadel_workspace_types::external_apps::ExternalAppRegistration,
    request: &StoredAuthorize,
    facts: &super::rules::MemberFacts,
    user_id: &str,
    issuer: String,
    key_fingerprint: String,
) -> Result<ConsentView, NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let workspace_name = backend
        .get_workspace(WORKSPACE_ROOT_ID)
        .await?
        .map(|w| w.name)
        .ok_or_else(|| NetworkError::msg("the workspace is not initialised"))?;
    Ok(ConsentView {
        ticket: ticket.to_string(),
        client_id: app.client_id.clone(),
        app_name: app.draft.name.clone(),
        app_description: app.draft.description.clone(),
        app_homepage: app.draft.homepage.clone(),
        app_icon_webp_base64: app.draft.icon_webp_base64.clone(),
        registered_by: app.created_by.clone(),
        registered_at_s: app.created_at_s,
        return_origin: request
            .return_origin()
            .ok_or_else(|| NetworkError::msg("a stored attempt without a return origin"))?,
        redirect_uri: request.redirect_uri.clone(),
        grants: offers(&request.grants, app, facts),
        workspace_name,
        issuer,
        key_fingerprint,
        signed_in_as: user_id.to_string(),
        signed_in_name: display_name(kernel, user_id)
            .await?
            .ok_or_else(|| NetworkError::msg("the signed-in account has no record"))?,
    })
}
