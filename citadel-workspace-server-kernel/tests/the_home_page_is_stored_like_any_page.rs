//! # The workspace home keeps a page of its own
//!
//! The home is the workspace root, which is never a stored node, so its page could not be saved.
//! It is saved now by the request that saves any page, `UpdateNode.mdx_content`, under the same
//! permission (`EditMdx`, at the root), the same apps-header rule and the same announcement, and
//! read by the request that reads any node. Until somebody saves it, it reads as empty.

use citadel_workspace_server_kernel::handlers::domain::node_ops::AsyncNodeOperations;
use citadel_workspace_server_kernel::kernel::async_kernel::BroadcastAudience;
use citadel_workspace_server_kernel::kernel::command_processor::async_process_command::process_command_with_user;
use citadel_workspace_server_kernel::WORKSPACE_ROOT_ID as ROOT;
use citadel_workspace_types::structs::{mdx_content_hash, NodeEntityType, Permission};
use citadel_workspace_types::{
    UpdateOperation, WorkspaceProtocolRequest as Request, WorkspaceProtocolResponse as Response,
};
use common::member_test_utils::{insert_user_with_role, join_root, GateKernel as Kernel};
use common::roles_fixture::MEMBER_ROLE_ID;
use common::workspace_test_utils::{create_test_kernel, TEST_ADMIN_USER_ID as ADMIN};

const PAGE: &str = "# Welcome\n\nThis is home.";
const WITH_HEADER: &str =
    "{/* @citadel-apps 1 {\"require\":[{\"app\":\"com.acme.kanban\",\"min\":\"1.0.0\",\"surface\":\"none\"}]} */}\nBody";

fn save(node_id: &str, mdx: &str) -> Request {
    Request::UpdateNode {
        node_id: node_id.to_string(),
        name: None,
        description: None,
        mdx_content: Some(mdx.to_string()),
        rules: None,
        chat_enabled: None,
        is_default: None,
        metadata: None,
    }
}

async fn ask(kernel: &Kernel, user: &str, request: Request) -> Response {
    process_command_with_user(kernel, &request, user)
        .await
        .expect("dispatch")
}

async fn page(kernel: &Kernel) -> (String, String) {
    let root = kernel
        .domain_operations
        .get_node(ADMIN, ROOT)
        .await
        .unwrap();
    (root.mdx_content, root.mdx_content_hash)
}

async fn member(kernel: &Kernel, user: &str) {
    insert_user_with_role(kernel, user, MEMBER_ROLE_ID).await;
    join_root(kernel, user).await;
}

async fn grant(kernel: &Kernel, user: &str, domain_id: &str, permission: Permission) {
    let granted = ask(
        kernel,
        ADMIN,
        Request::UpdateMemberPermissions {
            user_id: user.to_string(),
            domain_id: domain_id.to_string(),
            permissions: vec![permission],
            operation: UpdateOperation::Set,
        },
    )
    .await;
    assert!(matches!(granted, Response::Success(_)), "{granted:?}");
}

fn assert_refused(answer: &Response, why: &str) {
    assert!(
        matches!(answer, Response::Error(e) if e.contains(why)),
        "expected a refusal naming {why:?}, got {answer:?}"
    );
}

#[tokio::test]
async fn a_saved_home_page_is_read_back_with_its_hash() {
    let kernel = create_test_kernel().await;
    assert_eq!(page(&kernel).await, (String::new(), mdx_content_hash("")));

    let Response::Node(answer) = ask(&kernel, ADMIN, save(ROOT, PAGE)).await else {
        panic!("a save is answered with the node");
    };
    assert_eq!(
        (answer.id.as_str(), answer.mdx_content.as_str()),
        (ROOT, PAGE)
    );
    assert_eq!(page(&kernel).await, (PAGE.into(), mdx_content_hash(PAGE)));

    // The root is still no stored node, so the tree an older page lists is unchanged.
    let listed = kernel
        .domain_operations
        .list_nodes(ADMIN, None, None, None)
        .await
        .unwrap();
    assert!(listed.iter().all(|n| n.id != ROOT));
    let tree = kernel
        .domain_operations
        .get_tree_structure(ADMIN, Some(ROOT), None)
        .await
        .unwrap();
    assert_eq!(tree.node.mdx_content, PAGE);
}

#[tokio::test]
async fn a_save_is_announced_to_who_may_read_the_home() {
    let kernel = create_test_kernel().await;
    let mut heard = kernel.subscribe_broadcast();
    ask(&kernel, ADMIN, save(ROOT, PAGE)).await;
    let mut announced = Vec::new();
    while let Ok(message) = heard.try_recv() {
        if let Response::NodeContentUpdated {
            node_id,
            mdx_content,
            mdx_content_hash: hash,
            ..
        } = &message.response
        {
            assert!(matches!(&message.audience, BroadcastAudience::Node(id) if id == ROOT));
            announced.push((node_id.clone(), mdx_content.clone(), hash.clone()));
        }
    }
    assert_eq!(
        announced,
        [(ROOT.into(), PAGE.into(), mdx_content_hash(PAGE))]
    );
}

#[tokio::test]
async fn the_server_refuses_a_member_who_may_not_edit_the_home() {
    let kernel = create_test_kernel().await;
    member(&kernel, "plain").await;
    ask(&kernel, ADMIN, save(ROOT, PAGE)).await;

    assert_refused(&ask(&kernel, "plain", save(ROOT, "mine")).await, "EditMdx");
    assert_eq!(page(&kernel).await.0, PAGE);

    // Editing one space is not editing the home; editing the workspace's pages is.
    let created = ask(
        &kernel,
        ADMIN,
        Request::CreateNode {
            parent_id: Some(ROOT.to_string()),
            entity_type: NodeEntityType::Child("Office".to_string()),
            name: "Platform".to_string(),
            description: String::new(),
            metadata: None,
        },
    )
    .await;
    let Response::Node(space) = created else {
        panic!("{created:?}")
    };
    grant(&kernel, "plain", &space.id, Permission::EditMdx).await;
    let own = ask(&kernel, "plain", save(&space.id, "ours")).await;
    assert!(matches!(own, Response::Node(_)), "{own:?}");
    assert_refused(&ask(&kernel, "plain", save(ROOT, "mine")).await, "EditMdx");
    grant(&kernel, "plain", ROOT, Permission::EditMdx).await;
    assert!(matches!(
        ask(&kernel, "plain", save(ROOT, "ours")).await,
        Response::Node(_)
    ));
    assert_eq!(page(&kernel).await.0, "ours");
}

#[tokio::test]
async fn a_banned_or_removed_member_reads_no_home_page() {
    let kernel = create_test_kernel().await;
    ask(&kernel, ADMIN, save(ROOT, PAGE)).await;
    for user in ["banned", "removed"] {
        member(&kernel, user).await;
        let read = ask(
            &kernel,
            user,
            Request::GetNode {
                node_id: ROOT.into(),
            },
        )
        .await;
        assert!(matches!(read, Response::Node(n) if n.mdx_content == PAGE));
    }
    kernel
        .domain_operations
        .ban_member(ADMIN, "banned")
        .await
        .unwrap();
    let gone = Request::RemoveMember {
        user_id: "removed".into(),
        domain_id: Some(ROOT.into()),
    };
    assert!(matches!(
        ask(&kernel, ADMIN, gone).await,
        Response::Success(_)
    ));
    let audience = BroadcastAudience::Node(ROOT.to_string());
    for user in ["banned", "removed"] {
        let read = ask(
            &kernel,
            user,
            Request::GetNode {
                node_id: ROOT.into(),
            },
        )
        .await;
        assert_refused(&read, "Permission denied");
        assert!(
            !kernel.may_receive(user, &audience).await,
            "{user} still hears saves"
        );
    }
}

#[tokio::test]
async fn the_apps_header_of_the_home_is_kept_as_a_pages_is() {
    let kernel = create_test_kernel().await;
    member(&kernel, "editor").await;
    grant(&kernel, "editor", ROOT, Permission::EditMdx).await;
    assert_refused(
        &ask(&kernel, "editor", save(ROOT, WITH_HEADER)).await,
        "apps header",
    );
    assert!(matches!(
        ask(&kernel, ADMIN, save(ROOT, WITH_HEADER)).await,
        Response::Node(_)
    ));
    assert_refused(
        &ask(&kernel, "editor", save(ROOT, "Body")).await,
        "apps header",
    );
}

#[tokio::test]
async fn the_server_says_it_stores_a_home_page() {
    let kernel = create_test_kernel().await;
    let answer = ask(&kernel, ADMIN, Request::GetServerCapabilities).await;
    assert!(
        matches!(
            answer,
            Response::ServerCapabilities {
                stores_home_page: Some(true),
                ..
            }
        ),
        "{answer:?}"
    );
}
