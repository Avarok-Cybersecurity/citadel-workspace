//! `grant_type=refresh_token` (contract §3, formats §4): a PQ-DPoP proof under the family's key,
//! `renew` effective now, rotation, and reuse of a rotated token killing the family.

use super::client_auth::active_client;
use super::facts::member_facts;
use super::issue::{id_token, mint_access, token_answer, Subject};
use super::records::HandleRecord;
use super::rules::effective_grants;
use super::token::{exact, invalid_grant, Answer};
use super::{fresh_handle, Refusal};
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::transaction::oauth_store::OAUTH_LOCK;
use citadel_identity::oauth::ReasonCode;
use citadel_identity::oauth::{
    endpoint, handle_digest, verify_dpop_proof, HandleKind, DPOP_SKEW_S, REFRESH_IDLE_S,
    REFRESH_MAX_S, TOKEN_PATH,
};
use citadel_identity::{base64url_decode, MlDsa65Pk};
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::external_apps::ExternalGrant;
use citadel_workspace_types::external_apps_protocol::{
    ExternalAppAuditEntry, ExternalAppAuditEvent,
};
use std::collections::BTreeMap;

fn bad_proof() -> Refusal {
    Refusal::new(
        ReasonCode::InvalidDpopProof,
        "the proof of possession is not valid",
    )
}

pub async fn refresh<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    form: &BTreeMap<String, String>,
    now_s: u64,
) -> Answer {
    if let Err(r) = exact(
        form,
        &["grant_type", "refresh_token", "client_id", "dpop_proof"],
        &[],
    ) {
        return Ok(Err(r));
    }
    let (client_id, token) = (&form["client_id"], &form["refresh_token"]);
    let app = match active_client(kernel, client_id).await? {
        Ok(app) => app,
        Err(r) => return Ok(Err(r)),
    };
    let backend = &kernel.domain_operations.backend_tx_manager;
    let _guard = OAUTH_LOCK.lock().await;
    let digest = handle_digest(token);
    let family_id = match backend.oauth_handle(&digest).await? {
        Some(HandleRecord::Refresh { family_id, .. }) => family_id,
        Some(HandleRecord::Rotated { family_id, .. }) => {
            if let Some(family) = backend.oauth_family(&family_id).await? {
                backend.delete_oauth_family(&family_id).await?;
                backend.delete_oauth_handle(&family.current_digest).await?;
                let event = ExternalAppAuditEvent::RefreshReuse {
                    user: family.user_id,
                };
                backend
                    .append_oauth_audit(ExternalAppAuditEntry {
                        at_s: now_s,
                        client_id: family.client_id,
                        event,
                    })
                    .await?;
            }
            return Ok(Err(invalid_grant()));
        }
        _ => return Ok(Err(invalid_grant())),
    };
    let Some(mut family) = backend.oauth_family(&family_id).await? else {
        return Ok(Err(invalid_grant()));
    };
    let lapsed = now_s.saturating_sub(family.last_used_at_s) > REFRESH_IDLE_S
        || now_s.saturating_sub(family.created_at_s) > REFRESH_MAX_S;
    if family.client_id != *client_id || family.current_digest != digest || lapsed {
        return Ok(Err(invalid_grant()));
    }
    let Some(pk) = base64url_decode(&family.dpop_pk)
        .ok()
        .and_then(|b| MlDsa65Pk::from_bytes(&b).ok())
    else {
        return Ok(Err(bad_proof()));
    };
    let (issuer, _) = super::consent::issuer_of(kernel)?;
    let issuer_domain = citadel_identity::canonical_domain(&issuer)
        .map_err(|_| NetworkError::msg("the server's issuer is not canonical"))?;
    let htu = endpoint(&issuer_domain, TOKEN_PATH);
    let Ok(opened) = verify_dpop_proof(&pk, &form["dpop_proof"], &htu, token, now_s, DPOP_SKEW_S)
    else {
        return Ok(Err(bad_proof()));
    };
    let jti = hex::encode(opened.jti);
    family
        .seen_jtis
        .retain(|(_, iat)| now_s.saturating_sub(*iat) <= 2 * DPOP_SKEW_S);
    if family.seen_jtis.iter().any(|(seen, _)| *seen == jti) {
        return Ok(Err(bad_proof()));
    }
    family.seen_jtis.push((jti, opened.iat));
    let mut grants = backend.oauth_grants(&family.user_id).await?;
    let Some(grant) = grants
        .iter_mut()
        .find(|g| g.grant_id == family.grant_id && g.epoch == family.epoch)
    else {
        return Ok(Err(invalid_grant()));
    };
    let facts = member_facts(kernel, &family.user_id).await?;
    let effective = effective_grants(&grant.consented, Some(&app), &facts);
    if !effective.contains(&ExternalGrant::Renew) {
        return Ok(Err(invalid_grant()));
    }
    grant.last_used_at_s = Some(now_s);
    let grant = grant.clone();
    backend.save_oauth_grants(&family.user_id, &grants).await?;
    let next = fresh_handle(HandleKind::Refresh)?;
    let family_end = family.created_at_s + REFRESH_MAX_S;
    let rotated = HandleRecord::Rotated {
        family_id: family_id.clone(),
        expires_at_s: family_end,
    };
    backend.delete_oauth_handle(&digest).await?;
    backend.put_oauth_handle(&digest, &rotated).await?;
    family.current_digest = handle_digest(&next);
    family.last_used_at_s = now_s;
    let current = HandleRecord::Refresh {
        family_id,
        expires_at_s: family_end,
    };
    backend
        .put_oauth_handle(&family.current_digest, &current)
        .await?;
    backend.save_oauth_family(&family).await?;
    let subject = Subject {
        client_id,
        user_id: &family.user_id,
        grant: &grant,
        effective: &effective,
    };
    let access = mint_access(kernel, &subject, now_s).await?;
    let id = id_token(kernel, &subject, "", now_s).await?;
    Ok(Ok(token_answer(
        &issuer,
        access,
        Some(next),
        id,
        &effective,
    )?))
}
