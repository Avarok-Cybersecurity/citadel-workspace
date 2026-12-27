//! On the SDK's own account files: each "start" opens the folder as a new agent does. The names
//! are ones nobody answers for, so what a lookup gives came from what was saved.

use super::*;
use citadel_sdk::prelude::{BackendType, StackedRatchet};
use citadel_user::auth::{DeclaredAuthenticationMode, PqAuthSide};
use citadel_user::client_account::ClientNetworkAccount;
use citadel_user::prelude::ConnectionInfo;

type Accounts = AccountManager<StackedRatchet, StackedRatchet>;
const ANA: u64 = 77;

async fn started(dir: &std::path::Path) -> Accounts {
    let backend = BackendType::Filesystem(dir.to_string_lossy().into_owned());
    Accounts::new(backend, None, None, None).await.unwrap()
}

/// An account registered to `url`, as the SDK records one.
async fn registered(accounts: &Accounts, url: &str) {
    let record = ClientNetworkAccount::new_from_network_personal(
        ANA,
        None,
        DeclaredAuthenticationMode::PostQuantum {
            username: "ana".into(),
            full_name: "ana".into(),
            side: PqAuthSide::Client,
        },
        ConnectionInfo {
            addr: at("127.0.0.1:1"),
        },
    )
    .await
    .unwrap();
    let store = accounts.get_persistence_handler();
    store.save_cnac(&record).await.unwrap();
    put(accounts, "_INTERNAL_SERVER_ENDPOINT", "url", url.as_bytes()).await;
    let recorded = load_server_endpoint(accounts, ANA).await.unwrap();
    assert_eq!(recorded.unwrap().as_str(), url);
}

async fn put(accounts: &Accounts, key: &str, sub_key: &str, value: &[u8]) {
    let store = accounts.get_persistence_handler();
    let value = value.to_vec();
    let _previous = store
        .store_byte_map_value(ANA, SELF_PEER_CID, key, sub_key, value)
        .await
        .unwrap();
}

fn at(address: &str) -> SocketAddr {
    address.parse().unwrap()
}

async fn saved(accounts: &Accounts) -> Option<Vec<SocketAddr>> {
    load(accounts, ANA).await.unwrap().map(|(_, found)| found)
}

#[tokio::test]
async fn a_restarted_agent_knows_where_its_server_was() {
    let dir = tempfile::tempdir().unwrap();
    let accounts = started(dir.path()).await;
    registered(&accounts, "wss://kept.invalid/").await;
    put(&accounts, KEY, SUB_KEY, b"192.0.2.1:443\n[2001:db8::1]:443").await;

    let accounts = started(dir.path()).await;
    let look = || egress::lookup_host_port("kept.invalid", 443);
    assert!(look().await.is_err(), "nobody answers for it");
    remember_all(&accounts).await;
    let there = [at("192.0.2.1:443"), at("[2001:db8::1]:443")];
    assert_eq!(look().await.unwrap(), there);
    save(&accounts, ANA).await.unwrap();
    assert_eq!(saved(&accounts).await.unwrap(), there, "and still does");
}

/// `localhost` resolves everywhere.
#[tokio::test]
async fn a_sign_in_saves_what_its_lookup_found() {
    let dir = tempfile::tempdir().unwrap();
    let accounts = started(dir.path()).await;
    registered(&accounts, "wss://localhost:7443/").await;
    save(&accounts, ANA).await.unwrap();
    assert_eq!(saved(&accounts).await, None, "nothing was looked up");
    let found = egress::lookup_host_port("localhost", 7443).await.unwrap();
    save(&accounts, ANA).await.unwrap();
    assert_eq!(saved(&accounts).await, Some(found));
}

#[tokio::test]
async fn a_server_that_shows_no_certificate_is_not_saved() {
    let dir = tempfile::tempdir().unwrap();
    let accounts = started(dir.path()).await;
    registered(&accounts, "ws://localhost:7080/").await;
    let _found = egress::lookup_host_port("localhost", 7080).await.unwrap();
    save(&accounts, ANA).await.unwrap();
    let store = accounts.get_persistence_handler();
    let kept = store.get_byte_map_value(ANA, SELF_PEER_CID, KEY, SUB_KEY);
    assert_eq!(kept.await.unwrap(), None);
}

#[tokio::test]
async fn an_account_that_is_removed_takes_its_servers_address_along() {
    let dir = tempfile::tempdir().unwrap();
    let accounts = started(dir.path()).await;
    registered(&accounts, "wss://gone.invalid/").await;
    put(&accounts, KEY, SUB_KEY, b"192.0.2.1:443").await;
    assert!(saved(&accounts).await.is_some());
    let store = accounts.get_persistence_handler();
    store.delete_cnac_by_cid(ANA).await.unwrap();
    let left = store.get_byte_map_value(ANA, SELF_PEER_CID, KEY, SUB_KEY);
    assert!(!matches!(left.await, Ok(Some(_))));
    let started = started(dir.path()).await;
    let left = started.get_persistence_handler();
    let left = left.get_byte_map_value(ANA, SELF_PEER_CID, KEY, SUB_KEY);
    assert!(!matches!(left.await, Ok(Some(_))), "nor at the next start");
}

#[tokio::test]
async fn what_cannot_be_read_is_an_error_and_never_an_address() {
    let dir = tempfile::tempdir().unwrap();
    let accounts = started(dir.path()).await;
    registered(&accounts, "wss://torn.invalid/").await;
    for torn in [&b"192.0.2.1:443\nhalf"[..], b"", b"\xff\xfe", &[b'\n'; 40]] {
        put(&accounts, KEY, SUB_KEY, torn).await;
        assert!(load(&accounts, ANA).await.is_err(), "{torn:?}");
        remember_all(&accounts).await;
        let look = egress::lookup_host_port("torn.invalid", 443).await;
        assert!(look.is_err(), "{torn:?}");
    }
}

#[test]
fn a_server_with_many_addresses_keeps_the_first_ones() {
    let many: Vec<_> = (1..=40).map(|n| at(&format!("192.0.2.{n}:443"))).collect();
    assert_eq!(read(&written(&many)).unwrap(), many[..MOST]);
}

#[test]
fn a_block_found_at_the_start_lasts_as_long_as_its_helper_says_or_its_limit() {
    let ready = |hold_left_secs| HelperStatus::Ready {
        hold_left_secs,
        ended: None,
    };
    let secs = |secs| Some(Duration::from_secs(secs));
    assert_eq!(block_left(&ready(Some(90))), secs(91));
    assert_eq!(block_left(&ready(None)), None);
    let unfinished = |at| block_left(&HelperStatus::RecoveryFailed { at });
    assert_eq!(unfinished(Stuck::Journal), secs(600), "it cannot say");
    assert_eq!(unfinished(Stuck::Dns), None);
    assert_eq!(block_left(&HelperStatus::Missing), None);
}
