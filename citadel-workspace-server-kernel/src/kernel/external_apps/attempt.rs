//! `POST /.citadel/oauth/attempt` (contract §2.2): the pop-up opens a sign-in before asking for
//! the credentials, so the consent that follows can prove its connection is newer.

use super::records::{HandleRecord, StoredAuthorize};
use super::{fresh_handle, Refusal};
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::transaction::oauth_store::OAUTH_LOCK;
use citadel_identity::oauth::ReasonCode;
use citadel_identity::oauth::{handle_digest, AuthorizeRequest, HandleKind, ATTEMPT_TTL_S};
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::external_apps::ExternalAppRegistration;

/// An opened attempt: the handle, shown once, and its lifetime.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OpenedAttempt {
    pub attempt: String,
    pub expires_in: u64,
}

/// Whether `app` may answer to `request`'s return target: exact, registered, still active.
pub fn check_target(
    app: Option<&ExternalAppRegistration>,
    request: &StoredAuthorize,
) -> Result<(), Refusal> {
    let Some(app) = app else {
        return Err(Refusal::new(
            ReasonCode::UnknownClient,
            "no such app is registered here",
        ));
    };
    if !app.is_active() {
        return Err(Refusal::new(
            ReasonCode::ClientDisabled,
            "an administrator has disabled this app",
        ));
    }
    match (&request.origin, &request.redirect_uri) {
        (Some(origin), None) if app.draft.allowed_origins.contains(origin) => Ok(()),
        (Some(_), None) => Err(Refusal::new(
            ReasonCode::OriginNotRegistered,
            "this origin is not the app's",
        )),
        (None, Some(uri)) if app.draft.redirect_uris.contains(uri) => Ok(()),
        _ => Err(Refusal::new(
            ReasonCode::RedirectNotRegistered,
            "this redirect URI is not the app's",
        )),
    }
}

/// Opens an attempt for the link's query string, or says why not.
pub async fn open_attempt<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    query: &str,
    now_ms: u64,
) -> Result<Result<OpenedAttempt, Refusal>, NetworkError> {
    let request = match AuthorizeRequest::parse(query) {
        Ok(request) => request,
        Err(e) => return Ok(Err(Refusal::new(e.code(), e.to_string()))),
    };
    let stored = StoredAuthorize::of(&request);
    let backend = &kernel.domain_operations.backend_tx_manager;
    let registry = backend.oauth_registry().await?;
    if let Err(refusal) = check_target(registry.get(&stored.client_id), &stored) {
        return Ok(Err(refusal));
    }
    let attempt = fresh_handle(HandleKind::Attempt)?;
    let record = HandleRecord::Attempt {
        request: stored,
        created_at_ms: now_ms,
        expires_at_s: now_ms / 1000 + ATTEMPT_TTL_S,
    };
    let _guard = OAUTH_LOCK.lock().await;
    backend
        .put_oauth_handle(&handle_digest(&attempt), &record)
        .await?;
    Ok(Ok(OpenedAttempt {
        attempt,
        expires_in: ATTEMPT_TTL_S,
    }))
}
