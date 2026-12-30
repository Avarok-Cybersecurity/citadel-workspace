//! A member is the same registration after the server restarts, so their role and their place in
//! the workspace are too. On the SQLite backend production uses, with an account the SDK
//! registered: the time it was registered is read back from the store each time.

use citadel_workspace_server_kernel::WORKSPACE_ROOT_ID;
use citadel_workspace_types::structs::User;
use common::roles_fixture::{ADMIN_ROLE_ID, MEMBER_ROLE_ID};
use common::sqlite_restart_test_utils::{
    boot_at, free_addr, register, stop, taking_typed_passwords, Kernel,
};
use std::time::Duration;

const MEMBER: &str = "erin1230";

async fn role(kernel: &Kernel) -> Option<String> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let user = backend.get_user(MEMBER).await.expect("read")?;
    user.role_id_in(WORKSPACE_ROOT_ID).map(str::to_string)
}

/// `MEMBER`'s role, once it is `wanted`.
async fn role_becomes(kernel: &Kernel, wanted: Option<&str>) {
    let mut left = 100;
    while role(kernel).await.as_deref() != wanted {
        left -= 1;
        assert!(left > 0, "the role never became {wanted:?}");
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

async fn store_as_admin(kernel: &Kernel) {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let mut user = User::new(MEMBER.to_string(), MEMBER.to_string());
    let roles = &mut user.workspace_roles;
    roles.insert(WORKSPACE_ROOT_ID.to_string(), ADMIN_ROLE_ID.to_string());
    backend.insert_user(MEMBER.into(), user).await.unwrap();
}

#[tokio::test(flavor = "multi_thread")]
async fn a_member_keeps_their_role_across_restarts() {
    citadel_logging::setup_log();
    let dir = tempfile::tempdir().expect("a directory");
    let db = dir.path().join("server.db");
    let addr = free_addr();
    let (kernel, task) = boot_at(addr, &db, taking_typed_passwords(), |_| {}).await;
    register(&kernel, addr, MEMBER).await;
    assert_eq!(role(&kernel).await.as_deref(), Some(MEMBER_ROLE_ID));
    store_as_admin(&kernel).await;
    stop(kernel, task).await;

    for _ in 0..2 {
        let (kernel, task) = boot_at(free_addr(), &db, taking_typed_passwords(), |_| {}).await;
        // The members are gone through as the server starts; it answers before that is done.
        tokio::time::sleep(Duration::from_secs(1)).await;
        assert_eq!(role(&kernel).await.as_deref(), Some(ADMIN_ROLE_ID));
        let backend = &kernel.domain_operations.backend_tx_manager;
        let root = backend.get_workspace(WORKSPACE_ROOT_ID).await.unwrap();
        assert!(root.unwrap().members.contains(&MEMBER.to_string()));
        stop(kernel, task).await;
    }
}

/// A record that outlived its account, as a server stopped in the middle of removing it leaves
/// behind, goes at the next start or before the name's next registration is served.
#[tokio::test(flavor = "multi_thread")]
async fn a_record_without_an_account_goes_at_a_start_or_a_connection() {
    citadel_logging::setup_log();
    let dir = tempfile::tempdir().expect("a directory");
    let db = dir.path().join("server.db");
    let (kernel, task) = boot_at(free_addr(), &db, taking_typed_passwords(), |_| {}).await;
    store_as_admin(&kernel).await;
    stop(kernel, task).await;

    let addr = free_addr();
    let (kernel, task) = boot_at(addr, &db, taking_typed_passwords(), |_| {}).await;
    role_becomes(&kernel, None).await;

    store_as_admin(&kernel).await;
    register(&kernel, addr, MEMBER).await;
    assert_eq!(role(&kernel).await.as_deref(), Some(MEMBER_ROLE_ID));
    stop(kernel, task).await;
}
