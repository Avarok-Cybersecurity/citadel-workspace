//! What a member was given is acted on without them, as an OAuth token does, only while their
//! account is there; and asking about a name leaves nothing behind. On the SQLite backend
//! production uses, whose account table the test can change while the server is stopped.

use citadel_workspace_server_kernel::kernel::command_processor::async_process_command::process_command_with_user;
use citadel_workspace_server_kernel::kernel::external_apps::facts::member_facts;
use citadel_workspace_types::{WorkspaceProtocolRequest, WorkspaceProtocolResponse};
use common::roles_fixture::{ADMIN_ROLE_ID, MEMBER_ROLE_ID};
use common::sqlite_restart_test_utils::{
    boot_at, free_addr, register, stop, taking_typed_passwords, Kernel,
};
use std::path::Path;

const MEMBER: &str = "erin1230";

async fn acts(kernel: &Kernel) -> bool {
    member_facts(kernel, MEMBER).await.expect("read").live
}

fn sql(db: &Path, statements: &str) {
    let store = rusqlite::Connection::open(db).expect("open");
    store.execute_batch(statements).expect("run");
}

/// How many registrations the server has a record of.
fn recorded(db: &Path) -> u64 {
    let store = rusqlite::Connection::open(db).expect("open");
    let count = "SELECT count(*) FROM bytemap WHERE id || sub_id LIKE '%workspace.registration.%'";
    store.query_row(count, [], |row| row.get(0)).expect("count")
}

#[tokio::test(flavor = "multi_thread")]
async fn a_recorded_member_acts_without_a_session_only_while_the_account_is_there() {
    citadel_logging::setup_log();
    let dir = tempfile::tempdir().expect("a directory");
    let db = dir.path().join("server.db");
    let addr = free_addr();
    let (kernel, task) = boot_at(addr, &db, taking_typed_passwords(), |_| {}).await;
    register(&kernel, addr, MEMBER).await;
    assert!(acts(&kernel).await);
    stop(kernel, task).await;

    // The account's row alone: what is stored under it stays, as in an incomplete restore.
    let gone = "PRAGMA foreign_keys = OFF;
        CREATE TABLE aside AS SELECT * FROM cnacs WHERE username = 'erin1230';
        DELETE FROM cnacs WHERE username = 'erin1230';";
    let back = "INSERT INTO cnacs SELECT * FROM aside;";
    for (change, there) in [(gone, false), (back, true)] {
        sql(&db, change);
        let (kernel, task) = boot_at(free_addr(), &db, taking_typed_passwords(), |_| {}).await;
        let backend = &kernel.domain_operations.backend_tx_manager;
        assert!(backend.get_user(MEMBER).await.expect("read").is_some());
        assert_eq!(acts(&kernel).await, there);
        stop(kernel, task).await;
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn asking_to_add_an_unknown_name_stores_nothing() {
    citadel_logging::setup_log();
    let dir = tempfile::tempdir().expect("a directory");
    let db = dir.path().join("server.db");
    let addr = free_addr();
    let (kernel, task) = boot_at(addr, &db, taking_typed_passwords(), |_| {}).await;
    register(&kernel, addr, MEMBER).await;
    assert_eq!(recorded(&db), 1, "the member's own");

    let add = WorkspaceProtocolRequest::AddMember {
        user_id: "nobody1230".to_string(),
        domain_id: None,
        role: MEMBER_ROLE_ID.to_string(),
        metadata: None,
    };
    for role in [MEMBER_ROLE_ID, ADMIN_ROLE_ID] {
        let backend = &kernel.domain_operations.backend_tx_manager;
        let mut member = backend.get_user(MEMBER).await.unwrap().unwrap();
        for held in member.workspace_roles.values_mut() {
            *held = role.to_string();
        }
        backend.insert_user(MEMBER.into(), member).await.unwrap();
        let answer = process_command_with_user(&kernel, &add, MEMBER).await;
        let expected = match role {
            MEMBER_ROLE_ID => "Permission denied",
            _ => "No account named",
        };
        assert!(
            matches!(&answer, Ok(WorkspaceProtocolResponse::Error(why)) if why.contains(expected)),
            "{answer:?}"
        );
        assert_eq!(recorded(&db), 1);
    }
    stop(kernel, task).await;
}
