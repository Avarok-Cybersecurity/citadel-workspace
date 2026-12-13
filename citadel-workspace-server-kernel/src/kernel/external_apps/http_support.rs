//! Driving the HTTP half in tests: a signed-in member's code, and calls as an app would make them.

use super::http::{handle, HttpAnswer, HttpCall};
use super::now_ms;
use super::test_support::*;
use crate::kernel::apps::test_support::Kernel;
use citadel_identity::oauth::{endpoint, form_encode, AppKey, Grant, TOKEN_PATH};
use citadel_workspace_types::external_apps::ExternalGrant;
use citadel_workspace_types::external_apps_protocol::{
    ExternalAppsRequest as Req, ExternalAppsResponse as Res,
};
use serde_json::Value;

pub const DPOP_SEED: [u8; 32] = [0x33; 32];

pub async fn call(
    kernel: &Kernel,
    method: &str,
    path: &str,
    auth: Option<&str>,
    body: &[(&str, &str)],
) -> HttpAnswer {
    let call = HttpCall {
        method: method.into(),
        path: path.into(),
        authorization: auth.map(str::to_string),
        origin: Some(ORIGIN.into()),
        body: form_encode(body),
    };
    handle(kernel, &call).await.expect("answered")
}

pub fn error(answer: &HttpAnswer) -> &str {
    answer.body["error"].as_str().unwrap_or("")
}

/// `user` signs in fresh and allows `chosen` of `asked`; the code.
pub async fn code_for(
    kernel: &Kernel,
    user: &str,
    client: &str,
    asked: &[Grant],
    chosen: &[ExternalGrant],
) -> String {
    let at = now_ms().unwrap();
    let opened = super::attempt::open_attempt(kernel, &link(client, asked), at)
        .await
        .unwrap()
        .unwrap();
    let described = ask(
        kernel,
        user,
        Some(connection(1, at + 1)),
        Req::Describe {
            attempt: opened.attempt,
        },
    )
    .await;
    let Res::Described { view } = described else {
        panic!("{described:?}")
    };
    let grants = chosen.iter().copied().collect();
    match ask(
        kernel,
        user,
        Some(connection(1, at + 1)),
        Req::Authorize {
            ticket: view.ticket,
            grants,
        },
    )
    .await
    {
        Res::Authorized { code, .. } => code,
        other => panic!("{other:?}"),
    }
}

pub fn dpop_pk() -> String {
    AppKey::dpop(&DPOP_SEED).public_key().to_base64url()
}

/// Exchanges `code` as a public client, binding the test DPoP key.
pub async fn exchange(kernel: &Kernel, client: &str, code: &str) -> HttpAnswer {
    let pk = dpop_pk();
    let body = [
        ("grant_type", "authorization_code"),
        ("code", code),
        ("code_verifier", VERIFIER),
        ("client_id", client),
        ("dpop_pk", pk.as_str()),
    ];
    call(kernel, "POST", TOKEN_PATH, None, &body).await
}

pub fn token_url() -> String {
    endpoint(
        &citadel_identity::canonical_domain("acme.example").unwrap(),
        TOKEN_PATH,
    )
}

/// Refreshes with a proof from `seed`, `jti` and the current time.
pub async fn renew(
    kernel: &Kernel,
    client: &str,
    refresh: &str,
    seed: [u8; 32],
    jti: [u8; 16],
) -> HttpAnswer {
    let now = now_ms().unwrap() / 1000;
    let proof = AppKey::dpop(&seed)
        .dpop_proof(&token_url(), refresh, now, &jti)
        .unwrap();
    let body = [
        ("grant_type", "refresh_token"),
        ("refresh_token", refresh),
        ("client_id", client),
        ("dpop_proof", proof.as_str()),
    ];
    call(kernel, "POST", TOKEN_PATH, None, &body).await
}

pub fn text<'a>(answer: &'a HttpAnswer, key: &str) -> &'a str {
    answer.body[key]
        .as_str()
        .unwrap_or_else(|| panic!("no {key} in {}", answer.body))
}

pub async fn userinfo(kernel: &Kernel, access: &str) -> HttpAnswer {
    let auth = format!("Bearer {access}");
    call(
        kernel,
        "GET",
        citadel_identity::oauth::USERINFO_PATH,
        Some(&auth),
        &[],
    )
    .await
}

pub fn has(body: &Value, key: &str) -> bool {
    body.get(key).is_some()
}
