//! Contract §4-§6 through the HTTP half: every use recomputes what a token is good for.

use super::http_support::*;
use super::test_support::*;
use super::token_tests::{signed_in, ALLOW};
use citadel_workspace_types::external_apps_protocol::ExternalAppsRequest as Req;

#[tokio::test]
async fn an_expired_or_unknown_access_token_is_refused() {
    let kernel = oauth_workspace().await;
    let (client, body) = signed_in(&kernel, "alice").await;
    assert_eq!(
        error(&userinfo(&kernel, "cwt_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA").await),
        "invalid_token"
    );
    let backend = &kernel.domain_operations.backend_tx_manager;
    let digest = citadel_identity::oauth::handle_digest(body["access_token"].as_str().unwrap());
    let mut record = backend.oauth_handle(&digest).await.unwrap().unwrap();
    if let super::records::HandleRecord::Access { expires_at_s, .. } = &mut record {
        *expires_at_s = super::now_s().unwrap();
    }
    backend.save_oauth_handle(&digest, &record).await.unwrap();
    let late = userinfo(&kernel, body["access_token"].as_str().unwrap()).await;
    assert_eq!((late.status, error(&late)), (401, "invalid_token"));
    let _ = client;
}

/// The subset rule at use: demotion narrows, losing UseExternalApps ends everything.
#[tokio::test]
async fn a_demoted_member_loses_what_their_role_no_longer_covers_at_the_next_use() {
    let kernel = oauth_workspace().await;
    let (_, body) = signed_in(&kernel, "alice").await;
    let access = body["access_token"].as_str().unwrap();
    let backend = &kernel.domain_operations.backend_tx_manager;
    let mut roles = backend.get_roles(crate::WORKSPACE_ROOT_ID).await.unwrap();
    let member = roles.roles.iter_mut().find(|r| r.id == "member").unwrap();
    member
        .permissions
        .remove(&citadel_workspace_types::structs::Permission::ViewMembers);
    backend
        .save_roles(crate::WORKSPACE_ROOT_ID, &roles)
        .await
        .unwrap();
    let narrowed = userinfo(&kernel, access).await;
    assert_eq!(narrowed.status, 200);
    assert!(!has(&narrowed.body, "members") && has(&narrowed.body, "name"));
    let mut roles = backend.get_roles(crate::WORKSPACE_ROOT_ID).await.unwrap();
    let member = roles.roles.iter_mut().find(|r| r.id == "member").unwrap();
    member
        .permissions
        .remove(&citadel_workspace_types::structs::Permission::UseExternalApps);
    backend
        .save_roles(crate::WORKSPACE_ROOT_ID, &roles)
        .await
        .unwrap();
    assert_eq!(error(&userinfo(&kernel, access).await), "invalid_token");
}

#[tokio::test]
async fn a_disabled_app_or_a_revoked_grant_ends_its_tokens() {
    let kernel = oauth_workspace().await;
    let (client, body) = signed_in(&kernel, "alice").await;
    let access = body["access_token"].as_str().unwrap();
    let disable = Req::SetDisabled {
        client_id: client.clone(),
        disabled: true,
        reason: "x".into(),
    };
    ask(&kernel, "boss", None, disable).await;
    assert_eq!(error(&userinfo(&kernel, access).await), "invalid_token");
    let refresh = body["refresh_token"].as_str().unwrap();
    assert_eq!(
        error(&renew(&kernel, &client, refresh, DPOP_SEED, [9; 16]).await),
        "client_disabled"
    );
    let enable = Req::SetDisabled {
        client_id: client.clone(),
        disabled: false,
        reason: String::new(),
    };
    ask(&kernel, "boss", None, enable).await;
    assert_eq!(userinfo(&kernel, access).await.status, 200);
    let revoke = Req::RevokeMemberGrant {
        user_id: "alice".into(),
        client_id: client,
    };
    ask(&kernel, "boss", None, revoke).await;
    assert_eq!(error(&userinfo(&kernel, access).await), "invalid_token");
}

/// Control: skip the epoch bump in `resource::revoke` → red.
#[tokio::test]
async fn revoking_a_refresh_token_ends_the_grants_access_tokens() {
    let kernel = oauth_workspace().await;
    let (client, body) = signed_in(&kernel, "alice").await;
    let refresh = body["refresh_token"].as_str().unwrap();
    let answer = call(
        &kernel,
        "POST",
        citadel_identity::oauth::REVOKE_PATH,
        None,
        &[("token", refresh), ("client_id", &client)],
    )
    .await;
    assert_eq!(answer.status, 200);
    assert_eq!(
        error(&userinfo(&kernel, body["access_token"].as_str().unwrap()).await),
        "invalid_token"
    );
}

#[tokio::test]
async fn cors_answers_only_the_apps_own_origin_and_discovery_names_no_classical_alg() {
    let kernel = oauth_workspace().await;
    let client = register(&kernel, ALLOW).await;
    let mut call_from_evil = super::http::HttpCall {
        method: "POST".into(),
        path: citadel_identity::oauth::TOKEN_PATH.into(),
        authorization: None,
        origin: Some("https://evil.example".into()),
        body: format!("grant_type=authorization_code&code=x&code_verifier=y&client_id={client}"),
    };
    assert_eq!(
        super::http::handle(&kernel, &call_from_evil)
            .await
            .unwrap()
            .allow_origin,
        None
    );
    call_from_evil.method = "GET".into();
    call_from_evil.path = citadel_identity::oauth::DISCOVERY_ALIAS_PATH.into();
    let discovery = super::http::handle(&kernel, &call_from_evil).await.unwrap();
    assert_eq!(
        discovery.body["id_token_signing_alg_values_supported"],
        serde_json::json!(["ML-DSA-65"])
    );
    assert_eq!(
        discovery.body["token_endpoint"],
        "https://acme.example/.citadel/oauth/token"
    );
}
