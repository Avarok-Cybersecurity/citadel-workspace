//! What a TURN server draft must be before it is stored, and what "Test connection" hands the
//! admin's agent. Driven through `process_command_with_user`, with no double.

use citadel_workspace_types::workspace_turn::{
    WorkspaceTurnPriority as P, WorkspaceTurnRefusal, WorkspaceTurnRequest as Req,
    WorkspaceTurnResponse,
};
use common::roles_fixture::OWNER_ROLE_ID;
use common::workspace_turn_test_utils::*;

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_invalid_draft_is_refused_and_nothing_is_stored() {
    let kernel = turn_kernel().await;
    enrol(&kernel, "olive", OWNER_ROLE_ID).await;
    let mut bad = secret_draft(P::BeforeCitadel);
    bad.urls = vec!["stun:private-relay.internal:3478".into()];
    let answer = ask(&kernel, "olive", Req::Add { server: bad }).await;
    let reason = refusal(&answer).expect("refused");
    assert_eq!(refusal_kind(&answer), Some(WorkspaceTurnRefusal::Invalid));
    assert!(reason.starts_with("URL 1 "), "{reason}");
    assert!(
        !reason.contains("private-relay"),
        "a refusal echoed the host: {reason}"
    );

    let mut lifetime = secret_draft(P::BeforeCitadel);
    lifetime.credential_lifetime_secs = Some(86_401);
    assert!(refusal(&ask(&kernel, "olive", Req::Add { server: lifetime }).await).is_some());
    let mut bare = secret_draft(P::BeforeCitadel);
    bare.credentials = None;
    assert!(refusal(&ask(&kernel, "olive", Req::Add { server: bare }).await).is_some());
    assert!(listed(ask(&kernel, "olive", Req::List).await).is_empty());
}

/// Credentials never leave the server for anyone: the admin's own test answer is for their
/// agent and holds a derived pair, never the shared secret.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_test_hands_the_admins_agent_a_derived_pair_never_the_secret() {
    let kernel = turn_kernel().await;
    enrol(&kernel, "olive", OWNER_ROLE_ID).await;
    let mut disabled = secret_draft(P::BeforeCitadel);
    disabled.enabled = false;
    let id = listed(ask(&kernel, "olive", Req::Add { server: disabled }).await)[0]
        .id
        .clone();

    match ask(&kernel, "olive", Req::TestRelay { id, tag: 41 }).await {
        WorkspaceTurnResponse::Relays {
            tag,
            grant: Some(grant),
            ..
        } => {
            assert_eq!(tag, 41);
            let server = &grant.ice_servers[0];
            assert!(server
                .username
                .as_deref()
                .is_some_and(|u| u.ends_with(":olive")));
            assert_ne!(server.credential.as_deref(), Some(SHARED_SECRET));
        }
        other => panic!("a disabled server is still tested: {other:?}"),
    }
}

/// The limits the list reports are the ones the server enforces: a client reading them, rather
/// than restating them, stops exactly where the server would refuse.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_listed_limits_are_the_enforced_ones() {
    let kernel = turn_kernel().await;
    enrol(&kernel, "olive", OWNER_ROLE_ID).await;
    let limits = match ask(&kernel, "olive", Req::List).await {
        WorkspaceTurnResponse::Servers { limits, .. } => limits,
        other => panic!("not the list: {other:?}"),
    };
    let labelled = |chars: u32| {
        let mut draft = secret_draft(P::AfterCitadel);
        draft.label = "x".repeat(chars as usize);
        Req::Add { server: draft }
    };
    let too_long = ask(&kernel, "olive", labelled(limits.max_label_chars + 1)).await;
    assert_eq!(refusal_kind(&too_long), Some(WorkspaceTurnRefusal::Invalid));
    for _ in 0..limits.max_servers {
        let answer = ask(&kernel, "olive", labelled(limits.max_label_chars)).await;
        assert_eq!(refusal_kind(&answer), None, "{answer:?}");
    }
    let over = ask(&kernel, "olive", labelled(1)).await;
    assert_eq!(refusal_kind(&over), Some(WorkspaceTurnRefusal::Limit));
}
