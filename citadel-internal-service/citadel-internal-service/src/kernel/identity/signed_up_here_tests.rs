//! On the SDK's own account files, each copy saved as a registration or an enrolment saves it.

use super::*;
use crate::kernel::pairing::set_aside;
use citadel_sdk::prelude::{BackendType, StackedRatchet};
use citadel_user::auth::{DeclaredAuthenticationMode, PqAuthSide};
use citadel_user::client_account::ClientNetworkAccount;
use citadel_user::prelude::ConnectionInfo;

const ANA: u64 = 78;

type Accounts = AccountManager<StackedRatchet, StackedRatchet>;

async fn accounts(dir: &std::path::Path) -> Accounts {
    let backend = BackendType::Filesystem(dir.to_string_lossy().into_owned());
    Accounts::new(backend, None, None, None).await.unwrap()
}

/// A new copy of the account, in place of any other.
async fn save_new_copy(accounts: &Accounts) {
    let record = ClientNetworkAccount::new_from_network_personal(
        ANA,
        None,
        DeclaredAuthenticationMode::PostQuantum {
            username: "ana@acme.example".into(),
            full_name: "ana".into(),
            side: PqAuthSide::Client,
        },
        ConnectionInfo {
            addr: "127.0.0.1:1".parse().unwrap(),
        },
    )
    .await
    .unwrap();
    accounts
        .get_persistence_handler()
        .save_cnac(&record)
        .await
        .unwrap();
}

#[tokio::test]
async fn a_copy_signed_up_here_says_so_across_a_restart_and_any_other_does_not() {
    let dir = tempfile::tempdir().unwrap();
    let first = accounts(dir.path()).await;
    save_new_copy(&first).await;
    assert!(!holds(&first, ANA).await.unwrap());
    store(&first, ANA).await.unwrap();
    assert!(holds(&first, ANA).await.unwrap());
    drop(first);
    assert!(holds(&accounts(dir.path()).await, ANA).await.unwrap());
}

/// A pairing puts back what the old copy kept: this record is not among it.
#[tokio::test]
async fn a_copy_paired_over_it_does_not_inherit_the_record() {
    let dir = tempfile::tempdir().unwrap();
    let accounts = accounts(dir.path()).await;
    save_new_copy(&accounts).await;
    store(&accounts, ANA).await.unwrap();
    let files = accounts.get_persistence_handler();
    set_aside::set_aside(files, ANA).await.unwrap();
    save_new_copy(&accounts).await;
    set_aside::put_back(files, ANA).await.unwrap();
    assert!(!holds(&accounts, ANA).await.unwrap());
    let kept = files
        .get_byte_map_value(ANA, 0, KEY, SUB_KEY)
        .await
        .unwrap();
    assert_eq!(kept, None);
}

/// Another copy's record, moved into this one by hand, is not this copy's.
#[tokio::test]
async fn a_record_of_another_key_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let accounts = accounts(dir.path()).await;
    save_new_copy(&accounts).await;
    store(&accounts, ANA).await.unwrap();
    let files = accounts.get_persistence_handler();
    let moved = files
        .get_byte_map_value(ANA, 0, KEY, SUB_KEY)
        .await
        .unwrap();
    save_new_copy(&accounts).await;
    let _none = files
        .store_byte_map_value(ANA, 0, KEY, SUB_KEY, moved.unwrap())
        .await
        .unwrap();
    assert!(!holds(&accounts, ANA).await.unwrap());
}
