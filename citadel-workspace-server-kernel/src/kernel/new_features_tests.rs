//! `ClaimNewFeatures` is true once per account per announcement set, on the real backend store.
//!
//! No mocks but one: `Failing`, a store whose write is refused, to show a failed record is never
//! answered true. Everything else runs the kernel's own `BackendTransactionManager` (its
//! in-memory test storage) and the real dispatch; "a restart" is a fresh ledger over the same
//! store, which is all a restarted server has. tests/new_features_survive_a_restart.rs runs the
//! same over a real SQLite backend and a real restart.

use super::async_kernel::AsyncWorkspaceServerKernel;
use super::command_processor::async_process_command::process_command_with_user_and_cid;
use super::new_features::{answer, show_update, NewFeaturesLedger, SeenNewFeatures};
use super::transaction::BackendTransactionManager;
use crate::{WorkspaceProtocolRequest, WorkspaceProtocolResponse};
use citadel_sdk::prelude::StackedRatchet;
use citadel_workspace_types::new_features::NEW_FEATURES_VERSION;

type Store = BackendTransactionManager<StackedRatchet>;
const ALICE: u64 = 0xA11CE;
const BOB: u64 = 0xB0B;

async fn ask(ledger: &NewFeaturesLedger, store: &Store, cid: u64, version: u32) -> bool {
    ledger.claim(store, cid, version).await.expect("claim")
}

#[test]
fn shown_unless_last_shown_exactly_this_set() {
    assert!(show_update(None, 1));
    assert!(show_update(Some(1), 2));
    assert!(show_update(Some(2), 1));
    assert!(!show_update(Some(1), 1));
}

#[tokio::test]
async fn the_first_ask_of_an_account_is_true_and_every_later_one_false() {
    let (ledger, store) = (NewFeaturesLedger::default(), Store::new());
    assert!(ask(&ledger, &store, ALICE, 1).await);
    assert!(!ask(&ledger, &store, ALICE, 1).await);
    assert!(!ask(&ledger, &store, ALICE, 1).await);
}

#[tokio::test]
async fn a_new_set_is_shown_once_more() {
    let (ledger, store) = (NewFeaturesLedger::default(), Store::new());
    assert!(ask(&ledger, &store, ALICE, 1).await);
    assert!(ask(&ledger, &store, ALICE, 2).await);
    assert!(!ask(&ledger, &store, ALICE, 2).await);
}

#[tokio::test]
async fn a_restart_with_the_same_set_shows_nothing() {
    let store = Store::new();
    assert!(ask(&NewFeaturesLedger::default(), &store, ALICE, 1).await);
    let restarted = NewFeaturesLedger::default();
    assert!(!ask(&restarted, &store, ALICE, 1).await);
    assert_eq!(store.seen(ALICE).await.unwrap(), Some(1));
}

#[tokio::test]
async fn two_accounts_are_independent() {
    let (ledger, store) = (NewFeaturesLedger::default(), Store::new());
    assert!(ask(&ledger, &store, ALICE, 1).await);
    assert!(ask(&ledger, &store, BOB, 1).await);
    assert!(!ask(&ledger, &store, ALICE, 1).await);
    assert!(!ask(&ledger, &store, BOB, 1).await);
}

struct Failing;

#[async_trait::async_trait]
impl SeenNewFeatures for Failing {
    async fn seen(&self, _cid: u64) -> Result<Option<u32>, String> {
        Ok(None)
    }
    async fn record(&self, _cid: u64, _version: u32) -> Result<(), String> {
        Err("the store refused the write".to_string())
    }
}

#[tokio::test]
async fn a_version_that_could_not_be_recorded_is_not_answered_true() {
    let response = answer(&NewFeaturesLedger::default(), &Failing, Some(ALICE), 1).await;
    assert!(
        matches!(&response, WorkspaceProtocolResponse::Error(why) if why.contains("refused the write")),
        "{response:?}"
    );
}

#[tokio::test]
async fn an_ask_without_a_session_is_refused() {
    let response = answer(&NewFeaturesLedger::default(), &Store::new(), None, 1).await;
    assert!(
        matches!(response, WorkspaceProtocolResponse::Error(_)),
        "{response:?}"
    );
}

async fn claim(kernel: &AsyncWorkspaceServerKernel<StackedRatchet>, user: &str, cid: u64) -> bool {
    let request = WorkspaceProtocolRequest::ClaimNewFeatures;
    match process_command_with_user_and_cid(kernel, &request, user, Some(cid)).await {
        Ok(WorkspaceProtocolResponse::NewFeatures { show_update }) => show_update,
        other => panic!("ClaimNewFeatures answered {other:?}"),
    }
}

#[tokio::test]
async fn the_kernel_answers_each_account_once_for_the_current_set() {
    let kernel = AsyncWorkspaceServerKernel::<StackedRatchet>::new(None);
    assert!(claim(&kernel, "alice", ALICE).await);
    // A second session or device of the same account, through another clone of the kernel.
    assert!(!claim(&kernel.clone(), "alice", ALICE).await);
    assert!(claim(&kernel, "bob", BOB).await);
    let backend = &kernel.domain_operations.backend_tx_manager;
    assert_eq!(
        backend.seen(ALICE).await.unwrap(),
        Some(NEW_FEATURES_VERSION)
    );
}
