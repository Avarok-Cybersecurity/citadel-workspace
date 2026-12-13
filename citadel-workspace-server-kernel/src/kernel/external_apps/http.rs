//! The app-facing HTTP half (contract §1): the host hands each `/.citadel/oauth/*` and discovery
//! request here as plain facts and sends back what this answers. No transport lives here.
//!
//! CORS is per client: a browser app is answered with `Access-Control-Allow-Origin` only from an
//! origin registered for the client the request names (or the token belongs to). The attempt is
//! the pop-up's own, same-origin, and never gets one.

use super::attempt::open_attempt;
use super::discovery::discovery_document;
use super::resource::{introspect, live_access, revoke, userinfo};
use super::{now_ms, Refusal};
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use citadel_identity::oauth::ReasonCode;
use citadel_identity::oauth::{
    form_decode, AttemptResponse, ErrorBody, ATTEMPT_PATH, DISCOVERY_ALIAS_PATH, DISCOVERY_PATH,
    INTROSPECT_PATH, REVOKE_PATH, TOKEN_PATH, USERINFO_PATH,
};
use citadel_sdk::prelude::{NetworkError, Ratchet};
use serde_json::{json, Value};
use std::collections::BTreeMap;

/// The longest body accepted, in bytes: a form carrying a 1952-byte key in base64url fits easily.
pub const MAX_BODY_BYTES: usize = 16 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HttpCall {
    pub method: String,
    pub path: String,
    pub authorization: Option<String>,
    pub origin: Option<String>,
    pub body: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct HttpAnswer {
    pub status: u16,
    pub body: Value,
    /// `Access-Control-Allow-Origin`, when the caller's origin is the app's.
    pub allow_origin: Option<String>,
}

fn refused(status: u16, refusal: Refusal) -> HttpAnswer {
    let body = ErrorBody {
        error: refusal.reason,
        error_description: refusal.detail,
    };
    let body =
        serde_json::to_value(body).unwrap_or_else(|_| json!({ "error": refusal.reason.as_str() }));
    HttpAnswer {
        status,
        body,
        allow_origin: None,
    }
}

fn settle(result: Result<Value, Refusal>) -> HttpAnswer {
    match result {
        Ok(body) => HttpAnswer {
            status: 200,
            body,
            allow_origin: None,
        },
        Err(refusal) => refused(refusal.reason.http_status(), refusal),
    }
}

/// `origin`, if it is registered for `client_id`.
async fn cors_for<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    client_id: Option<&str>,
    origin: Option<&str>,
) -> Result<Option<String>, NetworkError> {
    let (Some(client_id), Some(origin)) = (client_id, origin) else {
        return Ok(None);
    };
    let registry = kernel
        .domain_operations
        .backend_tx_manager
        .oauth_registry()
        .await?;
    Ok(registry
        .get(client_id)
        .filter(|app| app.draft.allowed_origins.iter().any(|o| o == origin))
        .map(|_| origin.to_string()))
}

pub async fn handle<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    call: &HttpCall,
) -> Result<HttpAnswer, NetworkError> {
    let now_ms = now_ms()?;
    let now_s = now_ms / 1000;
    if call.body.len() > MAX_BODY_BYTES {
        return Ok(refused(
            413,
            Refusal::new(ReasonCode::InvalidRequest, "the body is too large"),
        ));
    }
    let form = || -> Result<BTreeMap<String, String>, Refusal> {
        form_decode(&call.body).map_err(|e| Refusal::new(ReasonCode::InvalidRequest, e.to_string()))
    };
    let origin = call.origin.as_deref();
    let answer = match (call.method.as_str(), call.path.as_str()) {
        ("GET", DISCOVERY_PATH | DISCOVERY_ALIAS_PATH) => {
            let mut answer = settle(Ok(discovery_document(kernel)?));
            answer.allow_origin = Some("*".to_string());
            answer
        }
        ("POST", ATTEMPT_PATH) => match open_attempt(kernel, &call.body, now_ms).await? {
            Ok(opened) => {
                let answer = AttemptResponse {
                    attempt: opened.attempt,
                    expires_in: opened.expires_in,
                };
                settle(Ok(
                    serde_json::to_value(answer).map_err(|e| NetworkError::msg(e.to_string()))?
                ))
            }
            Err(refusal) => refused(400, refusal),
        },
        ("POST", TOKEN_PATH | REVOKE_PATH | INTROSPECT_PATH) => {
            let form = match form() {
                Ok(form) => form,
                Err(refusal) => return Ok(refused(400, refusal)),
            };
            let result = match call.path.as_str() {
                TOKEN_PATH => match form.get("grant_type").map(String::as_str) {
                    Some("authorization_code") => {
                        super::token::exchange_code(kernel, &form, now_s).await?
                    }
                    Some("refresh_token") => super::refresh::refresh(kernel, &form, now_s).await?,
                    _ => Err(Refusal::new(
                        ReasonCode::InvalidRequest,
                        "grant_type is not supported",
                    )),
                },
                REVOKE_PATH => revoke(kernel, &form).await?,
                _ => introspect(kernel, &form, now_s).await?,
            };
            let mut answer = settle(result);
            answer.allow_origin =
                cors_for(kernel, form.get("client_id").map(String::as_str), origin).await?;
            answer
        }
        ("GET", USERINFO_PATH) => {
            let auth = call.authorization.as_deref();
            let mut answer = settle(userinfo(kernel, auth, now_s).await?);
            let token = auth.and_then(|a| a.strip_prefix("Bearer "));
            let client = match token {
                Some(token) => live_access(kernel, token, now_s)
                    .await?
                    .map(|l| l.client_id),
                None => None,
            };
            answer.allow_origin = cors_for(kernel, client.as_deref(), origin).await?;
            answer
        }
        _ => refused(
            404,
            Refusal::new(ReasonCode::InvalidRequest, "no such pq-oauth endpoint"),
        ),
    };
    Ok(answer)
}

impl<R: Ratchet + Send + Sync + 'static> AsyncWorkspaceServerKernel<R> {
    /// One pq-oauth HTTP request, answered (contract §1).
    pub async fn external_apps_http(&self, call: &HttpCall) -> Result<HttpAnswer, NetworkError> {
        handle(self, call).await
    }

    /// Forgets at most `batch` pq-oauth handles expired at `now_ms`; how many expired ones remain.
    pub async fn purge_external_apps(
        &self,
        now_ms: u64,
        batch: usize,
    ) -> Result<usize, NetworkError> {
        let now_s = now_ms / 1000;
        let backend = &self.domain_operations.backend_tx_manager;
        let _guard = crate::kernel::transaction::oauth_store::OAUTH_LOCK
            .lock()
            .await;
        backend.purge_oauth_handles(now_s, batch).await
    }
}
