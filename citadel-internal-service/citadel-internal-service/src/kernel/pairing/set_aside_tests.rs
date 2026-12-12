//! An old copy's records through a replacement, on the SDK's own account files: each "start"
//! opens the folder as a new agent does.

use super::*;
use citadel_sdk::prelude::{BackendType, StackedRatchet};
use citadel_user::account_manager::AccountManager;
use citadel_user::auth::{DeclaredAuthenticationMode, PqAuthSide};
use citadel_user::client_account::ClientNetworkAccount;
use citadel_user::prelude::ConnectionInfo;

const ANA: u64 = 77;
const PEER: u64 = 4242;

type Accounts = PersistenceHandler<StackedRatchet, StackedRatchet>;

async fn started(dir: &std::path::Path) -> Accounts {
    let backend = BackendType::Filesystem(dir.to_string_lossy().into_owned());
    AccountManager::<StackedRatchet, StackedRatchet>::new(backend, None, None, None)
        .await
        .unwrap()
        .get_persistence_handler()
        .clone()
}

/// What the SDK saves at a registration and again at an enrolment: a record with nothing in it.
async fn save_new_record(accounts: &Accounts) {
    let record = ClientNetworkAccount::new_from_network_personal(
        ANA,
        None,
        DeclaredAuthenticationMode::PostQuantum {
            username: "ana".into(),
            full_name: "ana".into(),
            side: PqAuthSide::Client,
        },
        ConnectionInfo {
            addr: "127.0.0.1:1".parse().unwrap(),
        },
    )
    .await
    .unwrap();
    accounts.save_cnac(&record).await.unwrap();
}

async fn write(accounts: &Accounts, key: &str, value: &str) {
    let value = value.as_bytes().to_vec();
    let _previous = accounts
        .store_byte_map_value(ANA, PEER, "messages", key, value)
        .await
        .unwrap();
}

async fn read(accounts: &Accounts, key: &str) -> Option<String> {
    let value = accounts
        .get_byte_map_value(ANA, PEER, "messages", key)
        .await
        .unwrap();
    value.map(|value| String::from_utf8(value).unwrap())
}

/// Control: `save_cnac` before `fill` in `put_back`, and the next start reads none of it.
#[tokio::test]
async fn the_new_record_has_what_the_old_one_kept_and_its_own_entries_stand() {
    let dir = tempfile::tempdir().unwrap();
    let accounts = started(dir.path()).await;
    save_new_record(&accounts).await;
    write(&accounts, "one", "unsent").await;
    write(&accounts, "two", "old").await;
    set_aside(&accounts, ANA).await.unwrap();
    save_new_record(&accounts).await;
    assert_eq!(read(&accounts, "one").await, None, "the SDK keeps it now");
    write(&accounts, "two", "new").await;
    put_back(&accounts, ANA).await.unwrap();

    let accounts = started(dir.path()).await;
    assert_eq!(read(&accounts, "one").await.as_deref(), Some("unsent"));
    assert_eq!(read(&accounts, "two").await.as_deref(), Some("new"));
    let left = accounts.get_byte_map_value(AGENT, ANA, KEY, SUB_KEY);
    assert_eq!(left.await.unwrap(), None, "nothing stays set aside");
}

/// Control: answer `Ok` at once from `put_back_all`.
#[tokio::test]
async fn an_agent_stopped_after_the_new_record_was_saved_puts_it_back_at_its_next_start() {
    let dir = tempfile::tempdir().unwrap();
    let accounts = started(dir.path()).await;
    save_new_record(&accounts).await;
    write(&accounts, "one", "unsent").await;
    set_aside(&accounts, ANA).await.unwrap();
    save_new_record(&accounts).await;
    drop(accounts);

    let accounts = started(dir.path()).await;
    assert_eq!(read(&accounts, "one").await, None);
    put_back_all(&accounts).await.unwrap();
    assert_eq!(read(&accounts, "one").await.as_deref(), Some("unsent"));
}
