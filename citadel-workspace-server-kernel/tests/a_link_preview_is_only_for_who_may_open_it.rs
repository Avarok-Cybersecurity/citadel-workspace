//! A link posted in the workspace gets a preview card only for a viewer who may open what it
//! points at, asked with the viewer's own session. Anyone else is told `LinkUnavailable`, the
//! answer an unknown link gets, so the card never says a thing exists or what it is called.
//! A preview changes nothing: a one-time link is still there to be opened afterwards.

use citadel_workspace_server_kernel::handlers::domain::node_ops::AsyncNodeOperations;
use citadel_workspace_types::secure_links::{
    LinkGrant, LinkPointer, NodePreview, SecureLinksRequest, SecureLinksResponse,
};
use citadel_workspace_types::structs::NodeEntityType;
use common::member_test_utils::GateKernel;
use common::roles_fixture::{BANNED, MEMBER_ROLE_ID, NO_ROLE};
use common::secure_links_test_utils::{
    create, enrol, expires, links, links_kernel, members, one_time, opened, resolve, HOUR_MS,
};
use common::workspace_test_utils::TEST_ADMIN_USER_ID;

const ROOT: &str = citadel_workspace_server_kernel::WORKSPACE_ROOT_ID;

/// An office "Ops" with a room "Plans" in it; the room's in-app path. No level is named, so the
/// preview calls it a "Space" (a_level_nobody_named_is_called_a_space.rs).
async fn room(kernel: &GateKernel) -> String {
    let make = |parent: String, level: &'static str, name: &'static str| async move {
        kernel
            .domain_operations
            .create_node(
                TEST_ADMIN_USER_ID,
                Some(&parent),
                &NodeEntityType::Child(level.to_string()),
                name,
                "",
                None,
            )
            .await
            .expect("an admin may create a node")
            .id
    };
    let office = make(ROOT.to_string(), "Office", "Ops").await;
    let room = make(office, "Room", "Plans").await;
    format!("/workspace?nodeId={room}")
}

async fn preview(kernel: &GateKernel, viewer: &str, link: LinkPointer) -> SecureLinksResponse {
    links(kernel, viewer, SecureLinksRequest::Preview { link })
        .await
        .expect("Preview is never an Error")
}

fn token(token: &str) -> LinkPointer {
    LinkPointer::Token {
        token: token.to_string(),
    }
}

fn target(target: &str) -> LinkPointer {
    LinkPointer::Target {
        target: target.to_string(),
    }
}

fn names_the_room(answer: &SecureLinksResponse, path: &str) -> bool {
    let expected = SecureLinksResponse::Previewed {
        target: path.to_string(),
        node: Some(NodePreview {
            name: "Plans".to_string(),
            level: "Space".to_string(),
            path: vec!["Ops".to_string()],
        }),
    };
    assert_eq!(
        *answer, expected,
        "the room, named for a viewer who may open it"
    );
    true
}

async fn people() -> (std::sync::Arc<GateKernel>, String) {
    let kernel = links_kernel(50, 0).await;
    for (id, role) in [
        ("alice", MEMBER_ROLE_ID),
        ("bob", MEMBER_ROLE_ID),
        ("carol", MEMBER_ROLE_ID),
        ("nobody", NO_ROLE),
        ("barred", BANNED),
    ] {
        enrol(&kernel, id, role).await;
    }
    let path = room(&kernel).await;
    (kernel, path)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_secure_link_is_previewed_for_the_people_it_admits_and_no_one_else() {
    let (kernel, path) = people().await;
    let (_, link) = create(&kernel, "alice", &path, members(&["bob"]), expires(HOUR_MS)).await;

    assert!(
        names_the_room(&preview(&kernel, "bob", token(&link)).await, &path),
        "bob is named and may view the room"
    );
    for outsider in ["carol", "nobody", "barred", "stranger"] {
        assert_eq!(
            preview(&kernel, outsider, token(&link)).await,
            SecureLinksResponse::LinkUnavailable,
            "{outsider} must learn nothing from the card"
        );
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_plain_link_is_previewed_for_members_who_may_view_it() {
    let (kernel, path) = people().await;
    assert!(names_the_room(
        &preview(&kernel, "carol", target(&path)).await,
        &path
    ));
    for outsider in ["nobody", "barred", "stranger"] {
        assert_eq!(
            preview(&kernel, outsider, target(&path)).await,
            SecureLinksResponse::LinkUnavailable,
            "{outsider}"
        );
    }
    // Control: a node that is not there, or not in the app at all, is as unknown as a bad token.
    for other in [
        "/workspace?nodeId=no-such-node",
        "https://evil.example/workspace",
        "//evil.example",
        "/settings",
    ] {
        assert_eq!(
            preview(&kernel, "carol", target(other)).await,
            SecureLinksResponse::LinkUnavailable,
            "{other}"
        );
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_preview_does_not_use_a_one_time_link_up() {
    let (kernel, path) = people().await;
    let (_, link) = create(
        &kernel,
        "alice",
        &path,
        members(&["bob"]),
        one_time(HOUR_MS),
    )
    .await;
    for _ in 0..3 {
        assert!(names_the_room(
            &preview(&kernel, "bob", token(&link)).await,
            &path
        ));
    }
    assert!(
        opened(&resolve(&kernel, "bob", &link).await, &path),
        "still there to open after its previews"
    );
    // Control: once it is spent, the card goes with it.
    assert_eq!(
        preview(&kernel, "bob", token(&link)).await,
        SecureLinksResponse::LinkUnavailable
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_deleted_or_unknown_link_shows_no_card() {
    let (kernel, path) = people().await;
    let (info, link) = create(
        &kernel,
        "alice",
        &path,
        vec![LinkGrant::Workspace],
        expires(HOUR_MS),
    )
    .await;
    assert!(
        names_the_room(&preview(&kernel, "carol", token(&link)).await, &path),
        "control: live, it is previewed"
    );
    links(&kernel, "alice", SecureLinksRequest::Delete { id: info.id })
        .await
        .expect("deleted");
    assert_eq!(
        preview(&kernel, "carol", token(&link)).await,
        SecureLinksResponse::LinkUnavailable
    );
    assert_eq!(
        preview(&kernel, "carol", token(&"x".repeat(43))).await,
        SecureLinksResponse::LinkUnavailable
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_folder_link_is_previewed_with_its_path_and_no_node() {
    let (kernel, _) = people().await;
    let folder = "/workspace?section=files&peer_id=server&path=%2Fplans";
    let (_, link) = create(
        &kernel,
        "alice",
        folder,
        members(&["bob"]),
        expires(HOUR_MS),
    )
    .await;
    assert_eq!(
        preview(&kernel, "bob", token(&link)).await,
        SecureLinksResponse::Previewed {
            target: folder.to_string(),
            node: None
        }
    );
    assert_eq!(
        preview(&kernel, "carol", token(&link)).await,
        SecureLinksResponse::LinkUnavailable
    );
    // A plain link to it names no node to check: membership is the whole gate.
    assert_eq!(
        preview(&kernel, "carol", target(folder)).await,
        SecureLinksResponse::Previewed {
            target: folder.to_string(),
            node: None
        }
    );
    for outsider in ["nobody", "barred", "stranger"] {
        assert_eq!(
            preview(&kernel, outsider, target(folder)).await,
            SecureLinksResponse::LinkUnavailable,
            "{outsider}"
        );
    }
}
