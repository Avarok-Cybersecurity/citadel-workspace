//! A member's agent asks for the workspace's own TURN servers (`MemberRelays`) and is handed
//! credentials minted for that member; "only ours" stops Citadel's relays being minted; and a
//! removed member flags every static pair for rotation.

use citadel_workspace_types::workspace_turn::{
    WorkspaceTurnPriority as P, WorkspaceTurnRefusal, WorkspaceTurnRequest as Req,
    WorkspaceTurnResponse,
};
use citadel_workspace_types::{WorkspaceProtocolRequest, WorkspaceProtocolResponse};
use common::citadel_relays_source::turn_kernel_with_citadel_relays;
use common::roles_fixture::{GUEST_ROLE_ID, MEMBER_ROLE_ID, OWNER_ROLE_ID};
use common::workspace_turn_test_utils::*;

fn grant_of(
    answer: WorkspaceTurnResponse,
) -> citadel_workspace_types::workspace_turn::WorkspaceRelayGrant {
    match answer {
        WorkspaceTurnResponse::Relays {
            grant: Some(grant), ..
        } => grant,
        other => panic!("no grant: {other:?}"),
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_member_gets_enabled_servers_minted_for_them_ranked_by_priority() {
    let kernel = turn_kernel_with_citadel_relays().await;
    enrol(&kernel, "olive", OWNER_ROLE_ID).await;
    enrol(&kernel, "mia", MEMBER_ROLE_ID).await;
    ask(
        &kernel,
        "olive",
        Req::Add {
            server: secret_draft(P::BeforeCitadel),
        },
    )
    .await;
    ask(
        &kernel,
        "olive",
        Req::Add {
            server: static_draft(P::AfterCitadel),
        },
    )
    .await;
    let mut off = static_draft(P::BeforeCitadel);
    off.enabled = false;
    off.label = "Disabled TURN".into();
    ask(&kernel, "olive", Req::Add { server: off }).await;

    let grant = grant_of(ask(&kernel, "mia", Req::MemberRelays { tag: 7 }).await);
    let labels: Vec<_> = grant
        .ice_servers
        .iter()
        .map(|s| s.label.clone().unwrap())
        .collect();
    assert_eq!(
        labels,
        vec!["Office TURN", "Branch TURN"],
        "disabled left out"
    );
    let rest = &grant.ice_servers[0];
    assert_eq!(rest.priority, Some(0), "before Citadel: the owned tier");
    assert!(rest.username.as_deref().unwrap().ends_with(":mia"));
    assert_eq!(
        grant.ice_servers[1].priority,
        Some(20),
        "after Cloudflare's 10"
    );
    assert_eq!(
        grant.ice_servers[1].credential.as_deref(),
        Some(STATIC_PASSWORD)
    );
    assert!(!grant.only_ours);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_guest_or_stranger_gets_no_relays_and_the_tag_comes_back() {
    let kernel = turn_kernel().await;
    enrol(&kernel, "olive", OWNER_ROLE_ID).await;
    enrol(&kernel, "gus", GUEST_ROLE_ID).await;
    ask(
        &kernel,
        "olive",
        Req::Add {
            server: static_draft(P::BeforeCitadel),
        },
    )
    .await;
    for user in ["gus", "nobody-at-all"] {
        match ask(&kernel, user, Req::MemberRelays { tag: 3 }).await {
            WorkspaceTurnResponse::Relays {
                tag: 3,
                grant: None,
                reason: Some(_),
                refusal: Some(WorkspaceTurnRefusal::NotForYourRole),
            } => {}
            other => panic!("{user} was handed relays: {other:?}"),
        }
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn only_ours_stops_citadels_relays_being_minted_and_is_told_to_agents() {
    let kernel = turn_kernel().await;
    enrol(&kernel, "olive", OWNER_ROLE_ID).await;
    enrol(&kernel, "mia", MEMBER_ROLE_ID).await;
    ask(
        &kernel,
        "olive",
        Req::Add {
            server: secret_draft(P::OnlyOurs),
        },
    )
    .await;

    assert!(grant_of(ask(&kernel, "mia", Req::MemberRelays { tag: 1 }).await).only_ours);
    match ask_raw(&kernel, "mia", WorkspaceProtocolRequest::GetIceServers).await {
        WorkspaceProtocolResponse::IceServersUnavailable { reason } => {
            assert!(reason.contains("only through its own"), "{reason}")
        }
        other => panic!("Citadel's relays were offered under only-ours: {other:?}"),
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_removed_member_flags_static_pairs_for_rotation_until_new_ones_are_saved() {
    let kernel = turn_kernel().await;
    enrol(&kernel, "olive", OWNER_ROLE_ID).await;
    enrol(&kernel, "mia", MEMBER_ROLE_ID).await;
    ask(
        &kernel,
        "olive",
        Req::Add {
            server: secret_draft(P::BeforeCitadel),
        },
    )
    .await;
    let listed_now = listed(
        ask(
            &kernel,
            "olive",
            Req::Add {
                server: static_draft(P::BeforeCitadel),
            },
        )
        .await,
    );
    let static_id = listed_now[1].id.clone();

    let removed = ask_raw(
        &kernel,
        "olive",
        WorkspaceProtocolRequest::RemoveMember {
            user_id: "mia".into(),
            domain_id: None,
        },
    )
    .await;
    assert!(
        matches!(removed, WorkspaceProtocolResponse::Success(_)),
        "{removed:?}"
    );

    let after = listed(ask(&kernel, "olive", Req::List).await);
    assert!(
        !after[0].rotate_advised,
        "a derived pair expires on its own"
    );
    assert!(
        after[1].rotate_advised,
        "a static pair the member held must be rotated"
    );

    let rotated = listed(
        ask(
            &kernel,
            "olive",
            Req::Update {
                id: static_id,
                server: static_draft(P::BeforeCitadel),
            },
        )
        .await,
    );
    assert!(
        !rotated[1].rotate_advised,
        "new credentials answer the advice"
    );
    match ask(&kernel, "mia", Req::MemberRelays { tag: 2 }).await {
        WorkspaceTurnResponse::Relays { grant: None, .. } => {}
        other => panic!("a removed member was handed relays: {other:?}"),
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_ban_flags_static_pairs_too() {
    let kernel = turn_kernel().await;
    enrol(&kernel, "olive", OWNER_ROLE_ID).await;
    enrol(&kernel, "mia", MEMBER_ROLE_ID).await;
    ask(
        &kernel,
        "olive",
        Req::Add {
            server: static_draft(P::BeforeCitadel),
        },
    )
    .await;
    ask_raw(
        &kernel,
        "olive",
        WorkspaceProtocolRequest::Ban {
            user_id: "mia".into(),
        },
    )
    .await;
    assert!(listed(ask(&kernel, "olive", Req::List).await)[0].rotate_advised);
}
