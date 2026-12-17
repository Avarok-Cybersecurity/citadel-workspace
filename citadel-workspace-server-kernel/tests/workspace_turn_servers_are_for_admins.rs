//! Workspace settings → Network: only `ManageNetwork` lists, adds, edits, deletes and tests the
//! workspace's own TURN servers, and no answer to anyone ever carries their credentials back.
//!
//! Driven through `process_command_with_user`, the dispatch every client request takes, with
//! the in-memory backend the kernel uses without a node: no double.

use citadel_workspace_types::structs::Permission;
use citadel_workspace_types::workspace_turn::{
    WorkspaceTurnCredentialKind, WorkspaceTurnPriority as P, WorkspaceTurnRefusal,
    WorkspaceTurnRequest as Req,
};
use common::member_test_utils::{member_holding, seed_role};
use common::roles_fixture::{ADMIN_ROLE_ID, GUEST_ROLE_ID, MEMBER_ROLE_ID, OWNER_ROLE_ID};
use common::workspace_turn_test_utils::*;

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_owner_or_admin_manages_the_servers_and_the_list_never_shows_credentials() {
    let kernel = turn_kernel().await;
    enrol(&kernel, "olive", OWNER_ROLE_ID).await;
    enrol(&kernel, "adam", ADMIN_ROLE_ID).await;

    let added = listed(
        ask(
            &kernel,
            "olive",
            Req::Add {
                server: secret_draft(P::BeforeCitadel),
            },
        )
        .await,
    );
    assert_eq!(added.len(), 1);
    let server = &added[0];
    assert!(server.has_credentials);
    assert_eq!(
        server.credential_kind,
        WorkspaceTurnCredentialKind::SharedSecret
    );
    assert_eq!(server.credential_lifetime_secs, Some(600));
    assert!(!server.rotate_advised);

    let both = listed(
        ask(
            &kernel,
            "adam",
            Req::Add {
                server: static_draft(P::AfterCitadel),
            },
        )
        .await,
    );
    assert_eq!(both.len(), 2);
    assert_eq!(listed(ask(&kernel, "adam", Req::List).await), both);

    let deleted = listed(
        ask(
            &kernel,
            "olive",
            Req::Delete {
                id: server.id.clone(),
            },
        )
        .await,
    );
    assert_eq!(deleted.len(), 1);
    assert_eq!(deleted[0].label, "Branch TURN");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_member_or_guest_is_refused_every_management_request() {
    let kernel = turn_kernel().await;
    enrol(&kernel, "olive", OWNER_ROLE_ID).await;
    enrol(&kernel, "mia", MEMBER_ROLE_ID).await;
    enrol(&kernel, "gus", GUEST_ROLE_ID).await;
    let id = listed(
        ask(
            &kernel,
            "olive",
            Req::Add {
                server: static_draft(P::BeforeCitadel),
            },
        )
        .await,
    )[0]
    .id
    .clone();

    for user in ["mia", "gus", "nobody-at-all"] {
        for request in [
            Req::List,
            Req::Add {
                server: secret_draft(P::OnlyOurs),
            },
            Req::Update {
                id: id.clone(),
                server: secret_draft(P::OnlyOurs),
            },
            Req::Delete { id: id.clone() },
            Req::TestRelay {
                id: id.clone(),
                tag: 9,
            },
        ] {
            let answer = ask(&kernel, user, request).await;
            assert!(
                refusal(&answer).is_some_and(|r| r.contains("ManageNetwork")),
                "{user} was not refused: {answer:?}"
            );
            assert_eq!(
                refusal_kind(&answer),
                Some(WorkspaceTurnRefusal::Permission)
            );
        }
    }
    let after = listed(ask(&kernel, "olive", Req::List).await);
    assert_eq!(
        after.len(),
        1,
        "nothing a refused request asked for happened"
    );
    assert_eq!(after[0].priority, P::BeforeCitadel);
}

/// Asked of the permission, not the role's name: a custom role holding `ManageNetwork` manages,
/// and one holding every other workspace permission does not.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn management_follows_the_permission() {
    let kernel = turn_kernel().await;
    seed_role(
        &kernel,
        "role-netops",
        150,
        &[Permission::ViewContent, Permission::ManageNetwork],
    )
    .await;
    let all_but: Vec<Permission> = Permission::ALL_VARIANTS
        .into_iter()
        .filter(|p| !matches!(p, Permission::All | Permission::ManageNetwork))
        .collect();
    seed_role(&kernel, "role-everything-else", 160, &all_but).await;
    member_holding(&kernel, "nora", "role-netops").await;
    member_holding(&kernel, "evan", "role-everything-else").await;

    assert!(refusal(&ask(&kernel, "nora", Req::List).await).is_none());
    assert!(refusal(&ask(&kernel, "evan", Req::List).await).is_some());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_edit_without_credentials_keeps_them_and_new_ones_replace_them() {
    let kernel = turn_kernel().await;
    enrol(&kernel, "olive", OWNER_ROLE_ID).await;
    let id = listed(
        ask(
            &kernel,
            "olive",
            Req::Add {
                server: secret_draft(P::BeforeCitadel),
            },
        )
        .await,
    )[0]
    .id
    .clone();

    let mut edit = secret_draft(P::AfterCitadel);
    edit.credentials = None;
    edit.enabled = false;
    edit.label = "Office TURN (backup)".into();
    let edited = listed(
        ask(
            &kernel,
            "olive",
            Req::Update {
                id: id.clone(),
                server: edit,
            },
        )
        .await,
    );
    assert_eq!(edited[0].label, "Office TURN (backup)");
    assert!(!edited[0].enabled);
    assert!(edited[0].has_credentials, "kept");
    assert_eq!(
        edited[0].credential_kind,
        WorkspaceTurnCredentialKind::SharedSecret
    );

    // A static pair without a lifetime onto a shared-secret server needs the new pair.
    let mut switch = static_draft(P::AfterCitadel);
    switch.credentials = None;
    assert!(refusal(
        &ask(
            &kernel,
            "olive",
            Req::Update {
                id: id.clone(),
                server: switch
            }
        )
        .await
    )
    .is_some());
    let switched = listed(
        ask(
            &kernel,
            "olive",
            Req::Update {
                id,
                server: static_draft(P::AfterCitadel),
            },
        )
        .await,
    );
    assert_eq!(
        switched[0].credential_kind,
        WorkspaceTurnCredentialKind::Static
    );
}
