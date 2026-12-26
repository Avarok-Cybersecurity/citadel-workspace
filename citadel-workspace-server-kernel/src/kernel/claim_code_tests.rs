//! Replacing the claim code of an unclaimed workspace, driven through the same `update_workspace`
//! a claim goes through and the same `inject_admin_user` a restart runs.

use super::async_kernel::AsyncWorkspaceServerKernel;
use super::claim_code::ClaimState;
use crate::handlers::domain::async_ops::AsyncWorkspaceOperations;
use crate::WORKSPACE_ROOT_ID;
use citadel_sdk::prelude::StackedRatchet;
use sha2::{Digest, Sha256};

type Kernel = AsyncWorkspaceServerKernel<StackedRatchet>;
const OLD: &str = "the-first-code";
const NEW: &str = "the-second-code";

fn sha(code: &str) -> String {
    hex::encode(Sha256::digest(code.as_bytes()))
}

async fn unclaimed() -> Kernel {
    let kernel = Kernel::new(None);
    let backend = &kernel.domain_operations.backend_tx_manager;
    backend.init().await.expect("init");
    kernel.inject_admin_user(OLD).await.expect("workspace");
    kernel
}

async fn claim(kernel: &Kernel, who: &str, code: &str) -> bool {
    kernel
        .domain_operations
        .update_workspace(who, WORKSPACE_ROOT_ID, None, None, None, code.to_string())
        .await
        .is_ok()
}

#[tokio::test]
async fn a_replaced_code_no_longer_claims_and_the_new_one_does() {
    let kernel = unclaimed().await;
    assert_eq!(
        kernel.replace_claim_code(NEW).await.expect("replace"),
        ClaimState::Unclaimed {
            password_sha256: sha(NEW)
        }
    );
    assert!(!claim(&kernel, "mallory", OLD).await, "the old code");
    assert!(claim(&kernel, "alice", NEW).await, "the new code");
}

#[tokio::test]
async fn a_claimed_workspace_keeps_its_code() {
    let kernel = unclaimed().await;
    assert!(claim(&kernel, "alice", OLD).await);
    let claimed = ClaimState::Claimed {
        password_sha256: sha(OLD),
    };
    assert_eq!(
        kernel.replace_claim_code(NEW).await.expect("replace"),
        claimed
    );
    assert_eq!(kernel.claim_state().await.expect("state"), claimed);
}

#[tokio::test]
async fn a_claim_racing_a_replacement_leaves_exactly_one_of_them_done() {
    for round in 0..50 {
        let kernel = unclaimed().await;
        let (claimed, after) = if round % 2 == 0 {
            tokio::join!(claim(&kernel, "alice", OLD), kernel.replace_claim_code(NEW))
        } else {
            let (after, claimed) =
                tokio::join!(kernel.replace_claim_code(NEW), claim(&kernel, "alice", OLD));
            (claimed, after)
        };
        let replaced = matches!(after.expect("replace"), ClaimState::Unclaimed { .. });
        assert_ne!(claimed, replaced, "round {round}");
        assert_eq!(claim(&kernel, "bob", NEW).await, replaced, "round {round}");
    }
}

#[tokio::test]
async fn a_node_restarted_without_a_configured_code_keeps_the_stored_one() {
    let kernel = unclaimed().await;
    kernel.replace_claim_code(NEW).await.expect("replace");
    kernel.inject_admin_user("").await.expect("restart");
    assert_eq!(
        kernel.claim_state().await.expect("state"),
        ClaimState::Unclaimed {
            password_sha256: sha(NEW)
        }
    );
}

#[tokio::test]
async fn before_the_workspace_exists_nothing_is_replaced() {
    let kernel = Kernel::new(None);
    let backend = &kernel.domain_operations.backend_tx_manager;
    backend.init().await.expect("init");
    assert_eq!(
        kernel.replace_claim_code(NEW).await.expect("replace"),
        ClaimState::Absent
    );
    assert!(kernel.replace_claim_code("").await.is_err());
}
