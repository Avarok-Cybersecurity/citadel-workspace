//! A wake link is stored like any link but listed in no member's index: its sender's own links
//! and limit never see it, and the hourly purge removes it at expiry all the same.

use super::mint::mint_wake_link;
use crate::kernel::secure_links::records::{index_key, record_key};
use crate::kernel::secure_links::test_support::{kernel_with_member, Kernel};
use crate::kernel::secure_links::token::digest_of;
use crate::kernel::wake_notices::test_support::TEST_POLICY;

use crate::kernel::wake_notices::test_support::DAY_MS;

async fn kernel() -> Kernel {
    let mut kernel = kernel_with_member("bob").await;
    kernel.set_wake_policy(TEST_POLICY);
    kernel
}

fn keys(kernel: &Kernel) -> Vec<String> {
    let entries = kernel.domain_operations.backend_tx_manager.stored_entries();
    entries.into_iter().map(|(k, _)| k).collect()
}

#[tokio::test]
async fn a_wake_link_is_in_no_index_and_is_purged_at_expiry() {
    let kernel = kernel().await;
    let minted = mint_wake_link(&kernel, "alice", "bob", "/messages", 1_000)
        .await
        .expect("minted");
    assert_eq!(minted.expires_ms, 1_000 + DAY_MS);
    let record = record_key(&digest_of(&minted.token));
    assert!(keys(&kernel).contains(&record));
    for owner in ["alice", "bob"] {
        assert!(
            !keys(&kernel).contains(&index_key(owner)),
            "{owner}'s index"
        );
    }

    assert_eq!(
        kernel
            .purge_expired_links(minted.expires_ms - 1, 10)
            .await
            .unwrap(),
        0
    );
    assert!(keys(&kernel).contains(&record), "live until it expires");
    assert_eq!(
        kernel
            .purge_expired_links(minted.expires_ms, 10)
            .await
            .unwrap(),
        0
    );
    assert!(!keys(&kernel).contains(&record), "purged at expiry");
    assert!(
        !keys(&kernel).contains(&index_key("alice")),
        "no index written by the purge"
    );
}

#[tokio::test]
async fn a_server_without_its_wake_policy_mints_nothing() {
    let kernel = kernel_with_member("bob").await;
    assert!(mint_wake_link(&kernel, "alice", "bob", "/messages", 0)
        .await
        .is_err());
    assert!(!keys(&kernel).iter().any(|key| key.contains(".links.")));
}

#[tokio::test]
async fn a_stored_wake_link_whose_target_left_the_app_is_never_handed_out() {
    use crate::kernel::command_processor::async_process_command::process_command_with_user;
    use crate::kernel::secure_links::records::LinkRecord;
    use crate::kernel::transaction::secure_links_store::LINKS_LOCK;
    use crate::{WorkspaceProtocolRequest, WorkspaceProtocolResponse};
    use citadel_workspace_types::secure_links::{SecureLinksRequest, SecureLinksResponse};

    let kernel = kernel().await;
    let minted = mint_wake_link(&kernel, "alice", "bob", "/messages", u64::MAX / 2)
        .await
        .expect("minted");
    let backend = &kernel.domain_operations.backend_tx_manager;
    let digest = digest_of(&minted.token);
    let stored = backend
        .link_by_digest(&digest)
        .await
        .unwrap()
        .expect("stored");
    // A record written by an older release, or altered at rest, with a target off the grammar.
    let altered = LinkRecord {
        target: "//evil.example/messages".to_string(),
        ..stored.clone()
    };
    {
        let _guard = LINKS_LOCK.lock().await;
        backend.update_link(&stored, &altered).await.unwrap();
    }
    let answer = process_command_with_user(
        &kernel,
        &WorkspaceProtocolRequest::SecureLinks(SecureLinksRequest::Resolve {
            token: minted.token,
        }),
        "bob",
    )
    .await
    .unwrap();
    assert!(
        matches!(
            answer,
            WorkspaceProtocolResponse::SecureLinks(SecureLinksResponse::LinkUnavailable)
        ),
        "{answer:?}"
    );
}
