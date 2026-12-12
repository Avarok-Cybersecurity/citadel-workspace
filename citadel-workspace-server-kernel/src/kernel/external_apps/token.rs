//! `POST /.citadel/oauth/token`, `grant_type=authorization_code` (contract §3). Refresh is
//! `refresh`. Every check has its own reason, in the contract's order; every code failure is the
//! one `invalid_grant`, to tell an attacker nothing.

use super::client_auth::{active_client, verify_assertion};
use super::facts::member_facts;
use super::issue::{id_token, mint_access, token_answer, Subject};
use super::records::{HandleRecord, RefreshFamily};
use super::rules::effective_grants;
use super::{fresh_handle, Refusal};
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::transaction::oauth_store::OAUTH_LOCK;
use citadel_identity::oauth::ReasonCode;
use citadel_identity::oauth::{
    challenge_matches, handle_digest, HandleKind, MAX_CODE_FAILURES, TOKEN_PATH,
};
use citadel_identity::{base64url_decode, MlDsa65Pk};
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::external_apps::ExternalGrant;
use citadel_workspace_types::external_apps_protocol::{
    ExternalAppAuditEntry, ExternalAppAuditEvent,
};
use serde_json::Value;
use std::collections::BTreeMap;

pub type Answer = Result<Result<Value, Refusal>, NetworkError>;

pub(super) fn invalid_grant() -> Refusal {
    Refusal::new(ReasonCode::InvalidGrant, "the code or token is not valid")
}

/// The fields `form` must hold exactly, or `invalid_request`.
pub(super) fn exact(
    form: &BTreeMap<String, String>,
    required: &[&str],
    optional: &[&str],
) -> Result<(), Refusal> {
    if let Some(missing) = required.iter().find(|k| !form.contains_key(**k)) {
        return Err(Refusal::new(
            ReasonCode::InvalidRequest,
            format!("{missing} is missing"),
        ));
    }
    if let Some(extra) = form
        .keys()
        .find(|k| !required.contains(&k.as_str()) && !optional.contains(&k.as_str()))
    {
        return Err(Refusal::new(
            ReasonCode::InvalidRequest,
            format!("`{extra}` is not a parameter"),
        ));
    }
    Ok(())
}

pub async fn exchange_code<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    form: &BTreeMap<String, String>,
    now_s: u64,
) -> Answer {
    if let Err(r) = exact(
        form,
        &["grant_type", "code", "code_verifier", "client_id"],
        &["dpop_pk", "client_assertion"],
    ) {
        return Ok(Err(r));
    }
    let client_id = &form["client_id"];
    let dpop_pk = match form.get("dpop_pk").map(|pk| {
        base64url_decode(pk)
            .ok()
            .and_then(|b| MlDsa65Pk::from_bytes(&b).ok())
    }) {
        Some(None) => {
            return Ok(Err(Refusal::new(
                ReasonCode::InvalidRequest,
                "dpop_pk is not an ML-DSA-65 key",
            )))
        }
        Some(Some(_)) => form.get("dpop_pk").cloned(),
        None => None,
    };
    let backend = &kernel.domain_operations.backend_tx_manager;
    let app = match active_client(kernel, client_id).await? {
        Ok(app) => app,
        Err(r) => return Ok(Err(r)),
    };
    let _guard = OAUTH_LOCK.lock().await;
    let digest = handle_digest(&form["code"]);
    let Some(record) = backend.oauth_handle(&digest).await? else {
        return Ok(Err(invalid_grant()));
    };
    let HandleRecord::Code {
        client_id: issued_to,
        user_id,
        grant_id,
        epoch,
        code_challenge,
        nonce,
        expires_at_s,
        failures,
        ..
    } = record.clone()
    else {
        return Ok(Err(invalid_grant()));
    };
    let expired = now_s >= expires_at_s;
    if issued_to != *client_id
        || expired
        || !challenge_matches(&form["code_verifier"], &code_challenge)
    {
        if expired || failures + 1 >= MAX_CODE_FAILURES {
            backend.delete_oauth_handle(&digest).await?;
        } else {
            let mut counted = record;
            if let HandleRecord::Code { failures, .. } = &mut counted {
                *failures += 1;
            }
            backend.save_oauth_handle(&digest, &counted).await?;
        }
        return Ok(Err(invalid_grant()));
    }
    if let Err(r) = verify_assertion(&app, form, TOKEN_PATH, kernel, now_s).await? {
        return Ok(Err(r));
    }
    backend.delete_oauth_handle(&digest).await?;
    let mut grants = backend.oauth_grants(&user_id).await?;
    let Some(grant) = grants
        .iter_mut()
        .find(|g| g.grant_id == grant_id && g.epoch == epoch)
    else {
        return Ok(Err(invalid_grant()));
    };
    let facts = member_facts(kernel, &user_id).await?;
    let effective = effective_grants(&grant.consented, Some(&app), &facts);
    if effective.is_empty() {
        return Ok(Err(invalid_grant()));
    }
    let renew = effective.contains(&ExternalGrant::Renew);
    if renew && dpop_pk.is_none() {
        return Ok(Err(Refusal::new(
            ReasonCode::InvalidRequest,
            "dpop_pk is required when renew is granted",
        )));
    }
    grant.last_used_at_s = Some(now_s);
    let grant = grant.clone();
    backend.save_oauth_grants(&user_id, &grants).await?;
    let subject = Subject {
        client_id,
        user_id: &user_id,
        grant: &grant,
        effective: &effective,
    };
    let access = mint_access(kernel, &subject, now_s).await?;
    let refresh = match (renew, dpop_pk) {
        (true, Some(dpop_pk)) => Some(open_family(kernel, &subject, dpop_pk, now_s).await?),
        _ => None,
    };
    let id = id_token(kernel, &subject, &nonce, now_s).await?;
    let (issuer, _) = super::consent::issuer_of(kernel)?;
    backend
        .append_oauth_audit(ExternalAppAuditEntry {
            at_s: now_s,
            client_id: client_id.clone(),
            event: ExternalAppAuditEvent::CodeRedeemed {
                user: user_id.clone(),
            },
        })
        .await?;
    Ok(Ok(token_answer(&issuer, access, refresh, id, &effective)?))
}

/// A new refresh family bound to `dpop_pk`; its first token.
async fn open_family<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    subject: &Subject<'_>,
    dpop_pk: String,
    now_s: u64,
) -> Result<String, NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let refresh = fresh_handle(HandleKind::Refresh)?;
    let family = RefreshFamily {
        family_id: uuid::Uuid::new_v4().to_string(),
        client_id: subject.client_id.to_string(),
        user_id: subject.user_id.to_string(),
        grant_id: subject.grant.grant_id.clone(),
        epoch: subject.grant.epoch,
        current_digest: handle_digest(&refresh),
        dpop_pk,
        created_at_s: now_s,
        last_used_at_s: now_s,
        seen_jtis: Vec::new(),
    };
    backend.save_oauth_family(&family).await?;
    let record = HandleRecord::Refresh {
        family_id: family.family_id.clone(),
        expires_at_s: now_s + citadel_identity::oauth::REFRESH_MAX_S,
    };
    backend
        .put_oauth_handle(&family.current_digest, &record)
        .await?;
    Ok(refresh)
}
