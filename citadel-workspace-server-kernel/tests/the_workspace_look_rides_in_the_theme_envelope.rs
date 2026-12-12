//! The workspace's material and glass strength ride inside the theme envelope.
//!
//! The look (owner, 2026-12-10) added two things a workspace chooses beside its palette: a
//! material and a glass strength. The UI sends them as `appearance` in the same JSON it already
//! sent to UpdateWorkspaceTheme, with no new request, field or version. That only works if the
//! server keeps the envelope whole, tells every member, refuses whoever lacks Permission::Themes,
//! and does not disturb the rest of the metadata. This holds it to those four.
//!
//! No mocks: the real command processor, storage and broadcast channel.
use citadel_workspace_server_kernel::kernel::command_processor::async_process_command::process_command_with_user;
use citadel_workspace_server_kernel::WORKSPACE_ROOT_ID;
use citadel_workspace_types::structs::Workspace;
use citadel_workspace_types::{WorkspaceProtocolRequest, WorkspaceProtocolResponse};
use common::member_test_utils::{insert_user_with_role, join_root, GateKernel as Kernel};
use common::roles_fixture::MEMBER_ROLE_ID;
use common::workspace_test_utils::{create_test_kernel, TEST_ADMIN_PASSWORD, TEST_ADMIN_USER_ID};
use std::time::Duration;

/// What the theme manager sends: the palette as before, and the look beside it.
const WITH_LOOK: &[u8] =
    br##"{"v":1,"theme":{"id":"nord","name":"Nord"},"appearance":{"material":"glass","strength":"frost"}}"##;
/// What a client from before the look sends: the same envelope without it.
const WITHOUT_LOOK: &[u8] = br##"{"v":1,"theme":{"id":"nord","name":"Nord"}}"##;

fn theme(bytes: &[u8]) -> WorkspaceProtocolRequest {
    WorkspaceProtocolRequest::UpdateWorkspaceTheme {
        workspace_id: None,
        theme: bytes.to_vec(),
    }
}

async fn send(
    kernel: &Kernel,
    request: WorkspaceProtocolRequest,
    user: &str,
) -> WorkspaceProtocolResponse {
    process_command_with_user(kernel, &request, user)
        .await
        .expect("dispatch failed")
}

async fn stored(kernel: &Kernel) -> Workspace {
    kernel
        .domain_operations
        .backend_tx_manager
        .get_workspace(WORKSPACE_ROOT_ID)
        .await
        .expect("read failed")
        .expect("the root workspace exists")
}

fn metadata(workspace: &Workspace) -> serde_json::Value {
    if workspace.metadata.is_empty() {
        return serde_json::json!({});
    }
    serde_json::from_slice(&workspace.metadata).expect("metadata is JSON")
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_admin_saves_the_look_and_every_member_is_told() {
    let kernel = create_test_kernel().await;
    let mut rx = kernel.subscribe_broadcast();

    let response = send(&kernel, theme(WITH_LOOK), TEST_ADMIN_USER_ID).await;
    assert!(
        matches!(response, WorkspaceProtocolResponse::Workspace(_)),
        "the save is answered with the workspace; got {response:?}"
    );

    let meta = metadata(&stored(&kernel).await);
    assert_eq!(meta["theme"]["appearance"]["material"], "glass");
    assert_eq!(meta["theme"]["appearance"]["strength"], "frost");
    assert_eq!(
        meta["theme"]["theme"]["id"], "nord",
        "the palette beside the look is what an older client reads"
    );
    assert_eq!(meta["theme"]["v"], 1, "the envelope version is unchanged");

    let mut heard = false;
    while let Ok(Ok(msg)) = tokio::time::timeout(Duration::from_millis(200), rx.recv()).await {
        if let WorkspaceProtocolResponse::Workspace(w) = &msg.response {
            heard |= metadata(w)["theme"]["appearance"]["strength"] == "frost";
        }
    }
    assert!(
        heard,
        "a look reaching only the admin who set it leaves every member on the old one"
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_member_without_the_themes_permission_cannot_change_the_look() {
    let kernel = create_test_kernel().await;
    assert!(matches!(
        send(&kernel, theme(WITH_LOOK), TEST_ADMIN_USER_ID).await,
        WorkspaceProtocolResponse::Workspace(_)
    ));
    insert_user_with_role(&kernel, "mia", MEMBER_ROLE_ID).await;
    join_root(&kernel, "mia").await;

    let attempt =
        br##"{"v":1,"theme":{"id":"nord","name":"Nord"},"appearance":{"material":"classic","strength":"mist"}}"##;
    let response = send(&kernel, theme(attempt), "mia").await;
    assert!(
        matches!(&response, WorkspaceProtocolResponse::Error(e) if e.contains("Themes")),
        "a member without Themes is refused; got {response:?}"
    );
    assert_eq!(
        metadata(&stored(&kernel).await)["theme"]["appearance"]["material"],
        "glass",
        "a refused save changed what everyone sees"
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn saving_the_look_leaves_the_rest_of_the_metadata_alone() {
    let kernel = create_test_kernel().await;
    let initialise = WorkspaceProtocolRequest::UpdateWorkspace {
        workspace_id: None,
        name: None,
        description: None,
        workspace_master_password: TEST_ADMIN_PASSWORD.to_string(),
        metadata: Some(br#"{"initialized":true}"#.to_vec()),
    };
    assert!(matches!(
        send(&kernel, initialise, TEST_ADMIN_USER_ID).await,
        WorkspaceProtocolResponse::Workspace(_)
    ));

    assert!(matches!(
        send(&kernel, theme(WITH_LOOK), TEST_ADMIN_USER_ID).await,
        WorkspaceProtocolResponse::Workspace(_)
    ));
    let meta = metadata(&stored(&kernel).await);
    assert_eq!(
        meta["initialized"],
        serde_json::Value::Bool(true),
        "the look erased the initialisation marker"
    );
    assert_eq!(meta["theme"]["appearance"]["material"], "glass");
}

/// The stated cost of needing no protocol change: an older client's save carries no look, and the
/// workspace then reads as one whose theme predates the look. It must be that, not a half-kept look.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_older_clients_save_replaces_the_envelope_whole() {
    let kernel = create_test_kernel().await;
    assert!(matches!(
        send(&kernel, theme(WITH_LOOK), TEST_ADMIN_USER_ID).await,
        WorkspaceProtocolResponse::Workspace(_)
    ));
    assert!(matches!(
        send(&kernel, theme(WITHOUT_LOOK), TEST_ADMIN_USER_ID).await,
        WorkspaceProtocolResponse::Workspace(_)
    ));
    let meta = metadata(&stored(&kernel).await);
    assert_eq!(meta["theme"]["theme"]["id"], "nord");
    assert!(
        meta["theme"].get("appearance").is_none(),
        "the old look survived a save that did not carry it: {meta}"
    );
}
