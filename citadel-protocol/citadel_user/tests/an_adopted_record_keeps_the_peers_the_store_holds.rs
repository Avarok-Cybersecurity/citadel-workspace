//! The agents on one device hand an account record between their stores (the agent's handover).
//! A record copied before a peer was added must not take that peer away from the store that
//! adopts it: the server still lists the pair, and a dial looks the peer up in this store only.
#[path = "common/server_accounts.rs"]
mod server_accounts;

use citadel_io::tokio;
use citadel_user::backend::BackendType;
use server_accounts::{cheap_argon, file_backend, fresh_dir, manager, register_own};

#[tokio::test]
async fn a_record_from_before_a_peer_was_added_does_not_take_the_peer_away() {
    let dir = fresh_dir("adopt_keeps_peers");
    keeps_the_peer(file_backend(&dir)).await;
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn a_record_adopted_in_memory_does_not_take_the_peer_away() {
    keeps_the_peer(BackendType::InMemory).await;
}

async fn keeps_the_peer(backend: BackendType) {
    let store = manager(backend, cheap_argon()).await;
    let pers = store.get_persistence_handler();
    let cid = register_own(&store, "adopt_keeps_peers_owner").await;
    let before_the_peer = pers
        .stored_account_record(cid)
        .await
        .unwrap()
        .expect("the registered account has a record");

    let peer_cid = 0xC0FFEE;
    pers.register_p2p_as_client(cid, peer_cid, "adopt_keeps_peers_peer".into())
        .await
        .unwrap();
    pers.adopt_account_record(before_the_peer).await.unwrap();

    let peers = pers.get_hyperlan_peer_list(cid).await.unwrap();
    assert_eq!(
        peers,
        Some(vec![peer_cid]),
        "the adopted record took away a peer this store held"
    );
}

#[tokio::test]
async fn a_first_adoption_on_this_device_seeds_the_peers_from_the_record() {
    let (from_dir, to_dir) = (fresh_dir("adopt_seeds_from"), fresh_dir("adopt_seeds_to"));
    let from = manager(file_backend(&from_dir), cheap_argon()).await;
    let cid = register_own(&from, "adopt_seeds_owner").await;
    let peer_cid = 0xBEEF;
    let from_pers = from.get_persistence_handler();
    from_pers
        .register_p2p_as_client(cid, peer_cid, "adopt_seeds_peer".into())
        .await
        .unwrap();
    let record = from_pers.stored_account_record(cid).await.unwrap().unwrap();

    let to = manager(file_backend(&to_dir), cheap_argon()).await;
    let to_pers = to.get_persistence_handler();
    to_pers.adopt_account_record(record).await.unwrap();

    let peers = to_pers.get_hyperlan_peer_list(cid).await.unwrap();
    let _ = (
        std::fs::remove_dir_all(&from_dir),
        std::fs::remove_dir_all(&to_dir),
    );
    assert_eq!(
        peers,
        Some(vec![peer_cid]),
        "a new device starts with the record's peers"
    );
}
