//! Userinfo, revoke and introspect (contract §4, §5). Every answer recomputes the effective grants
//! for this request; a token is only a pointer to a grant record, never a statement of rights.

use super::client_auth::{active_client, verify_assertion};
use super::facts::member_facts;
use super::issue::wire_grants;
use super::profile_fields::fields_for;
use super::records::{GrantRecord, HandleRecord};
use super::rules::effective_grants;
use super::token::{exact, Answer};
use super::Refusal;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::transaction::oauth_store::OAUTH_LOCK;
use citadel_identity::oauth::ReasonCode;
use citadel_identity::oauth::{
    handle_digest, False, HandleKind, IntrospectResponse, True, INTROSPECT_PATH,
};
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::external_apps::ExternalGrant;
use serde_json::json;
use std::collections::{BTreeMap, BTreeSet};

pub fn invalid_token() -> Refusal {
    Refusal::new(ReasonCode::InvalidToken, "the access token is not valid")
}

/// A live access token's client, member, grant record and effective grants, now.
pub struct Live {
    pub client_id: String,
    pub user_id: String,
    pub grant: GrantRecord,
    pub effective: BTreeSet<ExternalGrant>,
    pub expires_at_s: u64,
}

/// What `token` (an access token) is good for now, if anything.
pub async fn live_access<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    token: &str,
    now_s: u64,
) -> Result<Option<Live>, NetworkError> {
    if !HandleKind::Access.matches(token) {
        return Ok(None);
    }
    let backend = &kernel.domain_operations.backend_tx_manager;
    let Some(HandleRecord::Access {
        client_id,
        user_id,
        grant_id,
        epoch,
        expires_at_s,
    }) = backend.oauth_handle(&handle_digest(token)).await?
    else {
        return Ok(None);
    };
    if now_s >= expires_at_s {
        return Ok(None);
    }
    let grants = backend.oauth_grants(&user_id).await?;
    let Some(grant) = grants
        .into_iter()
        .find(|g| g.grant_id == grant_id && g.epoch == epoch)
    else {
        return Ok(None);
    };
    let registry = backend.oauth_registry().await?;
    let facts = member_facts(kernel, &user_id).await?;
    let effective = effective_grants(&grant.consented, registry.get(&client_id), &facts);
    if effective.is_empty() {
        return Ok(None);
    }
    Ok(Some(Live {
        client_id,
        user_id,
        grant,
        effective,
        expires_at_s,
    }))
}

/// `GET userinfo` with `Authorization: Bearer <token>`.
pub async fn userinfo<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    authorization: Option<&str>,
    now_s: u64,
) -> Answer {
    let Some(token) = authorization.and_then(|a| a.strip_prefix("Bearer ")) else {
        return Ok(Err(invalid_token()));
    };
    let Some(live) = live_access(kernel, token, now_s).await? else {
        return Ok(Err(invalid_token()));
    };
    Ok(Ok(fields_for(kernel, &live, now_s).await?))
}

/// `POST revoke {token, client_id}`: always 200 for a well-formed body (RFC 7009 §2.2). An access
/// token dies; a refresh token ends its grant's every token by moving the grant's epoch.
pub async fn revoke<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    form: &BTreeMap<String, String>,
) -> Answer {
    if let Err(r) = exact(form, &["token", "client_id"], &[]) {
        return Ok(Err(r));
    }
    let backend = &kernel.domain_operations.backend_tx_manager;
    let digest = handle_digest(&form["token"]);
    let _guard = OAUTH_LOCK.lock().await;
    match backend.oauth_handle(&digest).await? {
        Some(HandleRecord::Access { client_id, .. }) if client_id == form["client_id"] => {
            backend.delete_oauth_handle(&digest).await?;
        }
        Some(HandleRecord::Refresh { family_id, .. }) => {
            if let Some(family) = backend.oauth_family(&family_id).await? {
                if family.client_id == form["client_id"] {
                    let mut grants = backend.oauth_grants(&family.user_id).await?;
                    if let Some(grant) = grants.iter_mut().find(|g| g.grant_id == family.grant_id) {
                        grant.epoch += 1;
                    }
                    backend.save_oauth_grants(&family.user_id, &grants).await?;
                    backend.delete_oauth_family(&family_id).await?;
                    backend.delete_oauth_handle(&digest).await?;
                }
            }
        }
        _ => {}
    }
    Ok(Ok(json!({})))
}

/// `POST introspect {token, client_id, client_assertion}`: confidential clients only.
pub async fn introspect<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    form: &BTreeMap<String, String>,
    now_s: u64,
) -> Answer {
    if let Err(r) = exact(form, &["token", "client_id", "client_assertion"], &[]) {
        return Ok(Err(r));
    }
    let app = match active_client(kernel, &form["client_id"]).await? {
        Ok(app) => app,
        Err(r) => return Ok(Err(r)),
    };
    {
        let _guard = OAUTH_LOCK.lock().await;
        if let Err(r) = verify_assertion(&app, form, INTROSPECT_PATH, kernel, now_s).await? {
            return Ok(Err(r));
        }
    }
    let live = live_access(kernel, &form["token"], now_s).await?;
    let answer = match live.filter(|l| l.client_id == app.client_id) {
        None => IntrospectResponse::Inactive { active: False },
        Some(live) => IntrospectResponse::Active {
            active: True,
            sub: super::profile_fields::subject_of(kernel, &live)?,
            grants: wire_grants(&live.effective),
            exp: live.expires_at_s,
            iss: super::consent::issuer_of(kernel)?.0,
            aud: live.client_id,
        },
    };
    Ok(Ok(
        serde_json::to_value(answer).map_err(|e| NetworkError::msg(e.to_string()))?
    ))
}
