//! Contract §3-§6 through the HTTP half: every threat-model case the kernel answers.

use super::http_support::*;
use super::test_support::*;
use crate::kernel::apps::test_support::Kernel;
use citadel_identity::oauth::{verify_id_token, Grant, IdTokenExpect};
use citadel_workspace_types::external_apps::ExternalGrant::{self, *};

pub(super) const ASK: &[Grant] = &[Grant::Profile, Grant::Renew, Grant::MembersRead];
pub(super) const ALLOW: &[ExternalGrant] = &[Profile, Renew, MembersRead];

pub(super) async fn signed_in(kernel: &Kernel, user: &str) -> (String, serde_json::Value) {
    let client = register(kernel, ALLOW).await;
    let code = code_for(kernel, user, &client, ASK, ALLOW).await;
    let answer = exchange(kernel, &client, &code).await;
    assert_eq!(answer.status, 200, "{}", answer.body);
    (client, answer.body)
}

#[tokio::test]
async fn a_code_becomes_tokens_and_a_verifiable_id_token() {
    let kernel = oauth_workspace().await;
    let (client, body) = signed_in(&kernel, "alice").await;
    assert_eq!(body["iss"], "acme.example");
    assert_eq!(
        body["grants"],
        serde_json::json!(["profile", "renew", "members.read"])
    );
    assert!(body["refresh_token"].as_str().unwrap().starts_with("cwr_"));
    let pk = kernel
        .server_identity()
        .as_ref()
        .unwrap()
        .key()
        .public_key()
        .clone();
    let expect = IdTokenExpect {
        issuer: "acme.example",
        client_id: &client,
        nonce: Some("nonce-nonce-nonce-1"),
        clock_skew_s: 60,
    };
    let claims = verify_id_token(
        body["id_token"].as_str().unwrap(),
        &pk,
        &expect,
        super::now_s().unwrap(),
    )
    .unwrap();
    assert_eq!(claims.preferred_username.as_deref(), Some("alice"));
    let other = register(&kernel, ALLOW).await;
    let other_sub = kernel
        .server_identity()
        .as_ref()
        .unwrap()
        .key()
        .pairwise_subject("alice", &other)
        .unwrap();
    assert_ne!(claims.sub, other_sub, "a pairwise subject per app");
    let info = userinfo(&kernel, body["access_token"].as_str().unwrap()).await;
    assert_eq!(info.status, 200);
    assert_eq!(info.body["sub"], claims.sub.as_str());
    assert!(has(&info.body, "members") && !has(&info.body, "tree") && !has(&info.body, "picture"));
    assert_eq!(info.allow_origin.as_deref(), Some(ORIGIN));
}

/// Control: drop `challenge_matches` from the code check in `token::exchange_code` → red.
#[tokio::test]
async fn a_code_is_single_use_bound_to_its_client_and_verifier_and_burns_after_five_failures() {
    let kernel = oauth_workspace().await;
    let client = register(&kernel, ALLOW).await;
    let other = register(&kernel, ALLOW).await;
    let code = code_for(&kernel, "alice", &client, ASK, ALLOW).await;
    assert_eq!(
        error(&exchange(&kernel, &other, &code).await),
        "invalid_grant",
        "another client"
    );
    let wrong = [
        ("grant_type", "authorization_code"),
        ("code", code.as_str()),
        (
            "code_verifier",
            "BBECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8",
        ),
        ("client_id", client.as_str()),
        ("dpop_pk", &dpop_pk()),
    ];
    assert_eq!(
        error(
            &call(
                &kernel,
                "POST",
                citadel_identity::oauth::TOKEN_PATH,
                None,
                &wrong
            )
            .await
        ),
        "invalid_grant"
    );
    assert_eq!(exchange(&kernel, &client, &code).await.status, 200);
    assert_eq!(
        error(&exchange(&kernel, &client, &code).await),
        "invalid_grant",
        "reused"
    );
    let code = code_for(&kernel, "alice", &client, ASK, ALLOW).await;
    for _ in 0..citadel_identity::oauth::MAX_CODE_FAILURES {
        call(
            &kernel,
            "POST",
            citadel_identity::oauth::TOKEN_PATH,
            None,
            &wrong.map(|(k, v)| {
                if k == "code" {
                    (k, code.as_str())
                } else {
                    (k, v)
                }
            }),
        )
        .await;
    }
    assert_eq!(
        error(&exchange(&kernel, &client, &code).await),
        "invalid_grant",
        "burnt by failures"
    );
}

#[tokio::test]
async fn renew_without_a_dpop_key_is_refused_at_exchange() {
    let kernel = oauth_workspace().await;
    let client = register(&kernel, ALLOW).await;
    let code = code_for(&kernel, "alice", &client, ASK, ALLOW).await;
    let body = [
        ("grant_type", "authorization_code"),
        ("code", code.as_str()),
        ("code_verifier", VERIFIER),
        ("client_id", client.as_str()),
    ];
    assert_eq!(
        error(
            &call(
                &kernel,
                "POST",
                citadel_identity::oauth::TOKEN_PATH,
                None,
                &body
            )
            .await
        ),
        "invalid_request"
    );
}

/// Controls: skip `verify_dpop_proof` in `refresh` → red; skip the jti check → red; skip the
/// `Rotated` branch's family kill → red.
#[tokio::test]
async fn a_refresh_token_needs_its_bound_key_rotates_and_reuse_kills_the_family() {
    let kernel = oauth_workspace().await;
    let (client, body) = signed_in(&kernel, "alice").await;
    let first = body["refresh_token"].as_str().unwrap().to_string();
    assert_eq!(
        error(&renew(&kernel, &client, &first, [0x44; 32], [1; 16]).await),
        "invalid_dpop_proof",
        "another key"
    );
    let renewed = renew(&kernel, &client, &first, DPOP_SEED, [2; 16]).await;
    assert_eq!(renewed.status, 200, "{}", renewed.body);
    let second = text(&renewed, "refresh_token").to_string();
    assert_eq!(
        error(&renew(&kernel, &client, &second, DPOP_SEED, [2; 16]).await),
        "invalid_dpop_proof",
        "a replayed jti"
    );
    assert_eq!(
        error(&renew(&kernel, &client, &first, DPOP_SEED, [3; 16]).await),
        "invalid_grant",
        "a rotated token"
    );
    assert_eq!(
        error(&renew(&kernel, &client, &second, DPOP_SEED, [4; 16]).await),
        "invalid_grant",
        "the family is dead"
    );
}
