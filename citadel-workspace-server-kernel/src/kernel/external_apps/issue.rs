//! Minting what the token endpoint answers (contract §3): an access token, the ID token, and the
//! JSON. The caller holds `OAUTH_LOCK` and has already decided the effective grants.

use super::facts::display_name;
use super::fresh_handle;
use super::records::{GrantRecord, HandleRecord};
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::identity_binding::IDENTITY_BINDING_KEY;
use citadel_identity::oauth::{
    handle_digest, Grant, HandleKind, IdClaims, TokenResponse, ACCESS_TTL_S, ID_TTL_S, TOKEN_TYPE,
};
use citadel_identity::{binding_from_base64url, fingerprint_grouped, verify_binding};
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::external_apps::ExternalGrant;
use citadel_workspace_types::structs::MetadataValue;
use serde_json::Value;
use std::collections::BTreeSet;

/// Who and what a token is for.
pub struct Subject<'a> {
    pub client_id: &'a str,
    pub user_id: &'a str,
    pub grant: &'a GrantRecord,
    pub effective: &'a BTreeSet<ExternalGrant>,
}

/// Stores a fresh access token for `subject`; the handle.
pub async fn mint_access<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    subject: &Subject<'_>,
    now_s: u64,
) -> Result<String, NetworkError> {
    let access = fresh_handle(HandleKind::Access)?;
    let record = HandleRecord::Access {
        client_id: subject.client_id.to_string(),
        user_id: subject.user_id.to_string(),
        grant_id: subject.grant.grant_id.clone(),
        epoch: subject.grant.epoch,
        expires_at_s: now_s + ACCESS_TTL_S,
    };
    let backend = &kernel.domain_operations.backend_tx_manager;
    backend
        .put_oauth_handle(&handle_digest(&access), &record)
        .await?;
    Ok(access)
}

/// The grouped fingerprint of `user_id`'s stored portable identity, re-verified.
pub async fn identity_fingerprint<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    user_id: &str,
    now_s: u64,
) -> Result<Option<String>, NetworkError> {
    let Some(identity) = kernel.server_identity().as_ref() else {
        return Ok(None);
    };
    let user = kernel
        .domain_operations
        .backend_tx_manager
        .get_user(user_id)
        .await?;
    let Some(MetadataValue::String(text)) =
        user.and_then(|u| u.metadata.get(IDENTITY_BINDING_KEY).cloned())
    else {
        return Ok(None);
    };
    let Ok(blob) = binding_from_base64url(&text) else {
        return Ok(None);
    };
    Ok(
        verify_binding(&blob, user_id, &identity.accepted_domains(), now_s)
            .ok()
            .map(|verified| fingerprint_grouped(&verified.pk)),
    )
}

/// The signed ID token for `subject` (formats §6).
pub async fn id_token<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    subject: &Subject<'_>,
    nonce: &str,
    now_s: u64,
) -> Result<String, NetworkError> {
    let identity = kernel
        .server_identity()
        .as_ref()
        .ok_or_else(|| NetworkError::msg("pq-oauth needs this server's identity configured"))?;
    let key = identity.key();
    let profile = subject.effective.contains(&ExternalGrant::Profile);
    let claims = IdClaims {
        iss: identity.plan().canonical.as_str().to_string(),
        aud: subject.client_id.to_string(),
        sub: key
            .pairwise_subject(subject.user_id, subject.client_id)
            .ok_or_else(|| NetworkError::msg("a user or client id too long for a subject"))?,
        iat: now_s,
        exp: now_s + ID_TTL_S,
        auth_time: subject.grant.auth_time_s,
        nonce: nonce.to_string(),
        grants: wire_grants(subject.effective),
        gid: subject.grant.grant_id.clone(),
        name: match profile {
            true => display_name(kernel, subject.user_id).await?,
            false => None,
        },
        preferred_username: profile.then(|| subject.user_id.to_string()),
        citadel_idfp: match subject.effective.contains(&ExternalGrant::Identity) {
            true => identity_fingerprint(kernel, subject.user_id, now_s).await?,
            false => None,
        },
    };
    key.sign_id_token(&claims)
        .ok_or_else(|| NetworkError::msg("the ID token could not be signed"))
}

/// The token endpoint's answer (contract §3).
pub fn token_answer(
    issuer: &str,
    access: String,
    refresh: Option<String>,
    id_token: String,
    effective: &BTreeSet<ExternalGrant>,
) -> Result<Value, NetworkError> {
    let answer = TokenResponse {
        token_type: TOKEN_TYPE.to_string(),
        access_token: access,
        expires_in: ACCESS_TTL_S,
        refresh_token: refresh,
        id_token,
        grants: wire_grants(effective),
        iss: issuer.to_string(),
    };
    serde_json::to_value(answer).map_err(|e| NetworkError::msg(e.to_string()))
}

/// Grants as the wire carries them.
pub fn wire_grants(effective: &BTreeSet<ExternalGrant>) -> BTreeSet<Grant> {
    effective.iter().map(|g| Grant::from(*g)).collect()
}
