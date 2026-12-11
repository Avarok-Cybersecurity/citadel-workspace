//! A workspace stored before its levels were called spaces: what the server now answers for it.
//!
//! Such a store says "Office" and "Room" because the old default wrote those words, not because
//! anybody chose them. The rule and its cases are in `kernel/transaction/level_names.rs`; this is
//! the path a page takes to it. No mocks: the real command processor and storage, and the schema
//! as an earlier server recorded it.

use citadel_workspace_server_kernel::kernel::command_processor::async_process_command::process_command_with_user;
use citadel_workspace_server_kernel::WORKSPACE_ROOT_ID;
use citadel_workspace_types::structs::{NodeEntityType, TreeSchema};
use citadel_workspace_types::{WorkspaceProtocolRequest, WorkspaceProtocolResponse};
use common::member_test_utils::GateKernel as Kernel;
use common::workspace_test_utils::{create_test_kernel, TEST_ADMIN_USER_ID};
use std::sync::Arc;

fn recorded() -> TreeSchema {
    serde_json::from_str(include_str!("fixtures/tree_schema.json")).expect("the record reads")
}

async fn send(kernel: &Kernel, request: WorkspaceProtocolRequest) -> WorkspaceProtocolResponse {
    process_command_with_user(kernel, &request, TEST_ADMIN_USER_ID)
        .await
        .expect("dispatch failed")
}

/// Keeps `schema` as the workspace's own, bypassing the handler, and reads it as a page does.
async fn read_back(schema: &TreeSchema) -> (Arc<Kernel>, TreeSchema) {
    let kernel = create_test_kernel().await;
    let backend = &kernel.domain_operations.backend_tx_manager;
    backend.save_tree_schema(schema).await.expect("stored");
    match send(&kernel, WorkspaceProtocolRequest::GetTreeSchema).await {
        WorkspaceProtocolResponse::TreeSchema(read) => (kernel, read),
        other => panic!("GetTreeSchema failed: {other:?}"),
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_stored_default_reads_as_spaces_and_keeps_its_ids() {
    let (_kernel, read) = read_back(&recorded()).await;
    assert_eq!(read.label_for("Office"), "Space");
    assert_eq!(read.label_for("Room"), "Space");
    // The ids are in every stored node and in links; only the words changed.
    assert_eq!(read.rules, recorded().rules);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn one_renamed_level_keeps_its_name() {
    let mut stored = recorded();
    stored.entity_type_configs[1].label = "Department".into();
    stored.entity_type_configs[1].plural_label = "Departments".into();
    let (_kernel, read) = read_back(&stored).await;
    assert_eq!(read.label_for("Office"), "Department");
    assert_eq!(read.label_for("Room"), "Space");
}

/// A page that loaded before the server was replaced still holds the old names and saves them back.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_older_client_saving_the_old_names_back_does_not_bring_them_back() {
    let kernel = create_test_kernel().await;
    let saved = send(
        &kernel,
        WorkspaceProtocolRequest::UpdateTreeSchema { schema: recorded() },
    )
    .await;
    match saved {
        WorkspaceProtocolResponse::TreeSchema(answer) => {
            assert_eq!(answer.label_for("Office"), "Space")
        }
        other => panic!("UpdateTreeSchema failed: {other:?}"),
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_refused_level_is_named_as_people_name_it() {
    let mut stored = recorded();
    stored.entity_type_configs[2].label = "Desk".into();
    let (kernel, _read) = read_back(&stored).await;
    let refused = send(
        &kernel,
        WorkspaceProtocolRequest::CreateNode {
            parent_id: Some(WORKSPACE_ROOT_ID.to_string()),
            entity_type: NodeEntityType::Child("Room".to_string()),
            name: "Standup".to_string(),
            description: String::new(),
            metadata: None,
        },
    )
    .await;
    match refused {
        WorkspaceProtocolResponse::Error(why) => assert!(
            why.contains("This kind of desk is not allowed inside that workspace"),
            "{why}"
        ),
        other => panic!("a level was accepted where the schema forbids it: {other:?}"),
    }
}
