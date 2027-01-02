//! A role table stored by an earlier server, read by the kernel: refused, not upgraded.
//!
//! The record is written as raw JSON, as an earlier server wrote it, which only a test inside
//! the crate can do.

use crate::kernel::secure_links::test_support::kernel_with_member;
use crate::WORKSPACE_ROOT_ID;
use citadel_workspace_types::roles::MEMBER_ROLE_ID;
use citadel_workspace_types::roles_stored::ROLE_TABLE_VERSION;
use citadel_workspace_types::structs::Permission;

#[tokio::test]
async fn a_role_table_from_an_earlier_server_is_refused() {
    let kernel = kernel_with_member("reader").await;
    let backend = &kernel.domain_operations.backend_tx_manager;
    let role = serde_json::json!({ "id": MEMBER_ROLE_ID, "name": "Member", "permissions": ["ViewContent"], "position": 200, "color": null });
    for earlier in [
        serde_json::json!({ "roles": [role.clone()], "default_role_id": MEMBER_ROLE_ID }),
        serde_json::json!({ "roles": [role.clone()], "default_role_id": MEMBER_ROLE_ID, "version": 1 }),
    ] {
        backend
            .backend_save("citadel_workspace.roles.workspace-root", &earlier)
            .await
            .expect("earlier table");
        assert!(
            backend.get_roles(WORKSPACE_ROOT_ID).await.is_err(),
            "read an earlier server's role table: {earlier}"
        );
    }
}

#[tokio::test]
async fn a_table_this_server_wrote_is_read() {
    let kernel = kernel_with_member("reader").await;
    let backend = &kernel.domain_operations.backend_tx_manager;
    let table = backend.get_roles(WORKSPACE_ROOT_ID).await.unwrap();
    backend.save_roles(WORKSPACE_ROOT_ID, &table).await.unwrap();
    assert_eq!(backend.get_roles(WORKSPACE_ROOT_ID).await.unwrap(), table);
}

/// A permission newer than the stored table moves nobody: the roles are read and written back as
/// they were, and only the Owner, whose role is never stored, holds it.
#[tokio::test]
async fn a_table_from_before_a_permission_keeps_every_role_as_it_was() {
    let kernel = kernel_with_member("reader").await;
    let backend = &kernel.domain_operations.backend_tx_manager;
    let newer = Permission::AppInstallAllowPublicWeb;
    let mut before = backend.get_roles(WORKSPACE_ROOT_ID).await.unwrap();
    for role in &mut before.roles {
        role.permissions.remove(&newer);
    }
    backend
        .save_roles(WORKSPACE_ROOT_ID, &before)
        .await
        .unwrap();
    let read = backend.get_roles(WORKSPACE_ROOT_ID).await.unwrap();
    assert_eq!(read.editable(), before.editable());
    for role in &read.roles {
        assert_eq!(role.permissions.contains(&newer), role.is_owner());
    }
}

/// What a server put back to an earlier release meets: a role naming a permission it does not
/// know. The table is refused whole and left as it is, so the newer server finds every role and
/// right again; read without the name, the next edit would have written the right away.
#[tokio::test]
async fn a_table_naming_an_unknown_permission_is_refused_and_left_alone() {
    let kernel = kernel_with_member("reader").await;
    let backend = &kernel.domain_operations.backend_tx_manager;
    let key = "citadel_workspace.roles.workspace-root";
    let role = serde_json::json!({ "id": MEMBER_ROLE_ID, "name": "Member", "permissions": ["ViewContent", "FromANewerServer"], "position": 200, "color": null });
    let newer = serde_json::json!({ "roles": [role], "default_role_id": MEMBER_ROLE_ID, "version": ROLE_TABLE_VERSION });
    backend.backend_save(key, &newer).await.expect("stored");
    assert!(backend.get_roles(WORKSPACE_ROOT_ID).await.is_err());
    let kept: Option<serde_json::Value> = backend.backend_get(key).await.expect("read");
    assert_eq!(kept, Some(newer));
}
