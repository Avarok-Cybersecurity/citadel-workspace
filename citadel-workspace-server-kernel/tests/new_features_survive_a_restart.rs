//! "What's new" is shown once per account, and a restart does not show it again: the version an
//! account was shown is in the backend, not the process. Runs the kernel over SQLite, stops it,
//! and starts a second on the same file (common/sqlite_restart_test_utils.rs).

use citadel_workspace_server_kernel::kernel::command_processor::async_process_command::process_command_with_user_and_cid;
use citadel_workspace_types::{WorkspaceProtocolRequest, WorkspaceProtocolResponse};
use common::sqlite_restart_test_utils::{boot, stop, Kernel};

const ALICE: u64 = 0xA11CE;
const BOB: u64 = 0xB0B;

async fn show_update(kernel: &Kernel, user: &str, cid: u64) -> bool {
    let request = WorkspaceProtocolRequest::ClaimNewFeatures;
    match process_command_with_user_and_cid(kernel, &request, user, Some(cid)).await {
        Ok(WorkspaceProtocolResponse::NewFeatures { show_update }) => show_update,
        other => panic!("ClaimNewFeatures answered {other:?}"),
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn an_account_shown_the_set_is_not_shown_it_again_after_a_restart() {
    let dir = std::env::temp_dir().join(format!("citadel-new-features-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).expect("temp dir");
    let db = dir.join("kernel.db");

    let (kernel, task) = boot(&db, |_| {}).await;
    assert!(
        show_update(&kernel, "alice", ALICE).await,
        "a first sign-in is shown the set"
    );
    assert!(
        !show_update(&kernel, "alice", ALICE).await,
        "and a second is not"
    );
    stop(kernel, task).await;

    let (kernel, task) = boot(&db, |_| {}).await;
    assert!(
        !show_update(&kernel, "alice", ALICE).await,
        "a restart showed the set again"
    );
    assert!(
        show_update(&kernel, "bob", BOB).await,
        "an account never shown it still is"
    );
    stop(kernel, task).await;
    let _ = std::fs::remove_dir_all(&dir);
}
