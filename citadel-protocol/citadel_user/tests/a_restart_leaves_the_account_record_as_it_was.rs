//! The installed agent stamps, at its start, what it changed before it stopped, and goes on under
//! a new lease (citadel-internal-service kernel/handover/side.rs `restarted`). A record whose
//! bytes changed only because the store was opened again would be stamped as a change of this
//! agent's, and outrank what a browser really did to it meanwhile.
#[path = "common/server_accounts.rs"]
mod server_accounts;

use citadel_io::tokio;
use server_accounts::{cheap_argon, file_backend, fresh_dir, manager, register_own};

#[tokio::test]
async fn an_account_record_is_the_same_after_the_store_is_opened_again() {
    let dir = fresh_dir("restart_same_record");
    let first = manager(file_backend(&dir), cheap_argon()).await;
    let cid = register_own(&first, "restart_same_record_owner").await;
    first
        .get_persistence_handler()
        .register_p2p_as_client(cid, 0xFACE, "restart_same_record_peer".into())
        .await
        .unwrap();
    let before = first
        .get_persistence_handler()
        .stored_account_record(cid)
        .await
        .unwrap();
    drop(first);

    let again = manager(file_backend(&dir), cheap_argon()).await;
    let after = again
        .get_persistence_handler()
        .stored_account_record(cid)
        .await
        .unwrap();
    let _ = std::fs::remove_dir_all(&dir);
    assert!(before.is_some());
    assert_eq!(after, before, "opening the store again changed the record");
}
