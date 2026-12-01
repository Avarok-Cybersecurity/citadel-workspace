//! What each Documents request needs, as `documents::required_permission` and
//! `chat_documents::required_channel_permission` decide it, written to
//! `bindings/document-permissions.json` for the UI: its document gates are tested against this
//! file, so the page can never ask for a different permission than the server enforces.

use citadel_workspace_types::chat_documents::required_channel_permission;
use citadel_workspace_types::documents::{required_permission, DocumentsRequest};
use citadel_workspace_types::structs::Permission;

fn requests() -> [(&'static str, DocumentsRequest); 4] {
    let node_id = String::from("node");
    [
        (
            "append",
            DocumentsRequest::Append {
                node_id: node_id.clone(),
                doc_version: 2,
                update: Vec::new(),
                client_seq: 1,
            },
        ),
        (
            "store_snapshot",
            DocumentsRequest::StoreSnapshot {
                node_id: node_id.clone(),
                doc_version: 2,
                snapshot: Vec::new(),
                upto_seq: 1,
            },
        ),
        (
            "pull",
            DocumentsRequest::Pull {
                node_id: node_id.clone(),
                since_seq: 0,
            },
        ),
        (
            "awareness",
            DocumentsRequest::Awareness {
                node_id,
                payload: Vec::new(),
            },
        ),
    ]
}

fn name(permission: Permission) -> String {
    format!("{permission:?}")
}

#[test]
fn the_document_permissions_are_exported_for_the_ui() {
    let mut page = serde_json::Map::new();
    let mut chat = serde_json::Map::new();
    for (kind, request) in requests() {
        page.insert(kind.into(), name(required_permission(&request)).into());
        chat.insert(
            kind.into(),
            name(required_channel_permission(&request)).into(),
        );
    }
    let text = serde_json::to_string_pretty(&serde_json::json!({ "page": page, "chat": chat }))
        .expect("serialises")
        + "\n";
    let path =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("bindings/document-permissions.json");
    std::fs::write(&path, text).expect("write bindings/document-permissions.json");
}
