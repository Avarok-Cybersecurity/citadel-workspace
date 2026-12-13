//! Which app is calling an HTTP endpoint: registered and active, and, for a confidential client,
//! a fresh ML-DSA-65 client assertion (formats §5) whose `jti` was never seen.

use super::records::HandleRecord;
use super::Refusal;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use citadel_identity::oauth::ReasonCode;
use citadel_identity::oauth::{endpoint, verify_client_assertion, DPOP_SKEW_S};
use citadel_identity::{base64url_decode, MlDsa65Pk};
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::external_apps::{ExternalAppKind, ExternalAppRegistration};
use std::collections::BTreeMap;

/// The registered, active app `client_id`, or `unknown_client` / `client_disabled`.
pub async fn active_client<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    client_id: &str,
) -> Result<Result<ExternalAppRegistration, Refusal>, NetworkError> {
    let registry = kernel
        .domain_operations
        .backend_tx_manager
        .oauth_registry()
        .await?;
    Ok(match registry.get(client_id) {
        None => Err(Refusal::new(
            ReasonCode::UnknownClient,
            "no such app is registered here",
        )),
        Some(app) if !app.is_active() => Err(Refusal::new(
            ReasonCode::ClientDisabled,
            "an administrator has disabled this app",
        )),
        Some(app) => Ok(app.clone()),
    })
}

/// The digest a seen `jti` is remembered under, scoped to its client and endpoint.
/// Client ids and paths hold no space, so the joined text is unambiguous.
fn jti_digest(client_id: &str, path: &str, jti: &[u8]) -> String {
    citadel_identity::oauth::handle_digest(&format!(
        "pq-oauth-jti-v1 {client_id} {path} {}",
        hex::encode(jti)
    ))
}

/// For a confidential `app`, the form's `client_assertion` for `path` must verify and be unseen;
/// a public app must send none. The caller holds `OAUTH_LOCK`.
pub async fn verify_assertion<R: Ratchet + Send + Sync + 'static>(
    app: &ExternalAppRegistration,
    form: &BTreeMap<String, String>,
    path: &str,
    kernel: &AsyncWorkspaceServerKernel<R>,
    now_s: u64,
) -> Result<Result<(), Refusal>, NetworkError> {
    let invalid = || {
        Ok(Err(Refusal::new(
            ReasonCode::InvalidClient,
            "the client assertion is not valid",
        )))
    };
    let assertion = form.get("client_assertion");
    let pk_text = match (&app.draft.kind, assertion) {
        (ExternalAppKind::Public, None) => return Ok(Ok(())),
        (ExternalAppKind::Public, Some(_)) | (ExternalAppKind::Confidential { .. }, None) => {
            return invalid()
        }
        (ExternalAppKind::Confidential { ml_dsa65_pk }, Some(_)) => ml_dsa65_pk,
    };
    let assertion = assertion.expect("matched Some above");
    let Some(pk) = base64url_decode(pk_text)
        .ok()
        .and_then(|b| MlDsa65Pk::from_bytes(&b).ok())
    else {
        return invalid();
    };
    let (issuer, _) = super::consent::issuer_of(kernel)?;
    let Ok(issuer) = citadel_identity::canonical_domain(&issuer) else {
        return Err(NetworkError::msg("the server's issuer is not canonical"));
    };
    let target = endpoint(&issuer, path);
    let Ok(opened) =
        verify_client_assertion(&pk, assertion, &app.client_id, &target, now_s, DPOP_SKEW_S)
    else {
        return invalid();
    };
    let backend = &kernel.domain_operations.backend_tx_manager;
    let digest = jti_digest(&app.client_id, path, &opened.jti);
    if backend.oauth_handle(&digest).await?.is_some() {
        return invalid();
    }
    let seen = HandleRecord::SeenJti {
        expires_at_s: now_s + 2 * DPOP_SKEW_S,
    };
    backend.put_oauth_handle(&digest, &seen).await?;
    Ok(Ok(()))
}
