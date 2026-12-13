//! Contract §2.2-§2.3: what an attempt and a consent refuse.

use super::attempt::open_attempt;
use super::flow_tests::{attempt, describe, ticket};
use super::now_ms;
use super::test_support::*;
use citadel_identity::oauth::Grant;
use citadel_workspace_types::external_apps::ExternalGrant;
use citadel_workspace_types::external_apps_protocol::{
    ExternalAppsRequest as Req, ExternalAppsResponse as Res, GrantOfferState,
};

#[tokio::test]
async fn an_attempt_is_bound_to_a_registered_origin_and_is_single_use() {
    let kernel = oauth_workspace().await;
    let client = register(&kernel, &[ExternalGrant::Profile]).await;
    let now = now_ms().unwrap();
    let wrong_origin = link(&client, &[Grant::Profile]).replace("notes.example", "evil.example");
    let refused = open_attempt(&kernel, &wrong_origin, now)
        .await
        .unwrap()
        .unwrap_err();
    assert_eq!(refused.reason.as_str(), "origin_not_registered");
    let unknown = link("cwa_AAAAAAAAAAAAAAAAAAAAAA", &[Grant::Profile]);
    assert_eq!(
        open_attempt(&kernel, &unknown, now)
            .await
            .unwrap()
            .unwrap_err()
            .reason
            .as_str(),
        "unknown_client"
    );
    let (attempt, at) = attempt(&kernel, &client, &[Grant::Profile]).await;
    ticket(&describe(&kernel, "alice", &attempt, 1, at + 1).await);
    assert_eq!(
        reason(&describe(&kernel, "alice", &attempt, 2, at + 2).await),
        Some("attempt_unknown")
    );
}

#[tokio::test]
async fn an_expired_attempt_is_refused() {
    let kernel = oauth_workspace().await;
    let client = register(&kernel, &[ExternalGrant::Profile]).await;
    let long_ago = now_ms().unwrap() - (citadel_identity::oauth::ATTEMPT_TTL_S + 1) * 1000;
    let opened = open_attempt(&kernel, &link(&client, &[Grant::Profile]), long_ago)
        .await
        .unwrap()
        .unwrap();
    let late = describe(&kernel, "alice", &opened.attempt, 1, long_ago + 1).await;
    assert_eq!(reason(&late), Some("attempt_expired"));
}

#[tokio::test]
async fn a_disabled_app_cannot_be_consented_to() {
    let kernel = oauth_workspace().await;
    let client = register(&kernel, &[ExternalGrant::Profile]).await;
    let (attempt, at) = attempt(&kernel, &client, &[Grant::Profile]).await;
    let disable = Req::SetDisabled {
        client_id: client.clone(),
        disabled: true,
        reason: "paused".into(),
    };
    assert!(matches!(
        ask(&kernel, "boss", None, disable).await,
        Res::Updated { .. }
    ));
    assert_eq!(
        reason(&describe(&kernel, "alice", &attempt, 1, at + 1).await),
        Some("client_disabled")
    );
}

#[tokio::test]
async fn over_cap_and_unasked_grants_are_never_granted() {
    let kernel = oauth_workspace().await;
    let client = register(&kernel, &[ExternalGrant::Profile]).await;
    let (attempt, at) = attempt(&kernel, &client, &[Grant::Profile, Grant::MembersRead]).await;
    let described = describe(&kernel, "alice", &attempt, 1, at + 1).await;
    let Res::Described { view } = &described else {
        panic!("{described:?}")
    };
    let members = view
        .grants
        .iter()
        .find(|o| o.grant == ExternalGrant::MembersRead)
        .unwrap();
    assert_eq!(members.state, GrantOfferState::NotAllowed);
    let chosen = [
        ExternalGrant::Profile,
        ExternalGrant::MembersRead,
        ExternalGrant::Workspace,
    ]
    .into_iter()
    .collect();
    let answer = ask(
        &kernel,
        "alice",
        Some(connection(1, at + 1)),
        Req::Authorize {
            ticket: view.ticket.clone(),
            grants: chosen,
        },
    )
    .await;
    assert!(matches!(answer, Res::Authorized { .. }), "{answer:?}");
    let Res::MyGrants { grants } = ask(&kernel, "alice", None, Req::ListMyGrants).await else {
        panic!()
    };
    assert_eq!(
        grants[0].consented,
        [ExternalGrant::Profile].into_iter().collect()
    );
}

#[tokio::test]
async fn a_member_whose_role_lacks_use_external_apps_cannot_consent() {
    let kernel = oauth_workspace().await;
    let client = register(&kernel, &[ExternalGrant::Profile]).await;
    let (attempt, at) = attempt(&kernel, &client, &[Grant::Profile]).await;
    // carol's custom role in the apps workspace has no UseExternalApps.
    assert_eq!(
        reason(&describe(&kernel, "carol", &attempt, 1, at + 1).await),
        Some("use_not_permitted")
    );
}
