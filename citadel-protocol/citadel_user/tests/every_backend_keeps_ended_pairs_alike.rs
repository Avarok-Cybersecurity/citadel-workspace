//! The pairs that ended, as each server backend keeps them: the same record for the same
//! accounts, cut to the same retention. Memory, files and the host's SQL (a Durable Object's)
//! run here; the SQL backend runs on SQLite with the `sql` feature. Redis needs a server, which
//! no test here starts.

#[path = "common/server_accounts.rs"]
mod server_accounts;
#[path = "common/sqlite_host.rs"]
mod sqlite_host;

use citadel_io::tokio;
use citadel_types::proto::{EndedBy, EndedPair, EndedPairRetention};
use citadel_user::backend::{ended_pairs, BackendType};
use server_accounts::{cheap_argon, file_backend, fresh_dir, manager, register, Manager};
use sqlite_host::SqliteHost;

const DAY: u64 = 86_400_000;
const NOW: u64 = 1_000 * DAY;
const RETENTION: EndedPairRetention = EndedPairRetention {
    max_age_ms: 30 * DAY,
    max_per_account: 2,
};

async fn accounts(backend: BackendType) -> (Manager, [u64; 4]) {
    let mgr = manager(backend, cheap_argon()).await;
    let mut cids = [0; 4];
    for (n, cid) in cids.iter_mut().enumerate() {
        *cid = register(&mgr, &format!("ended{n}"), "password123").await.0;
    }
    (mgr, cids)
}

fn ended(peer_cid: u64, ended_by: EndedBy, at_ms: u64) -> EndedPair {
    EndedPair {
        peer_cid,
        ended_by,
        at_ms,
    }
}

async fn each_side_is_kept(backend: BackendType) {
    let (mgr, [a, b, ..]) = accounts(backend).await;
    let pers = mgr.get_persistence_handler();
    ended_pairs::on_ended(pers, &RETENTION, a, b, NOW)
        .await
        .unwrap();
    let of_a = ended_pairs::of(pers, &RETENTION, a, NOW).await.unwrap();
    let of_b = ended_pairs::of(pers, &RETENTION, b, NOW).await.unwrap();
    assert_eq!(of_a, [ended(b, EndedBy::ThisAccount, NOW)]);
    assert_eq!(of_b, [ended(a, EndedBy::Peer, NOW)]);
}

async fn a_pair_ended_again_is_one_record(backend: BackendType) {
    let (mgr, [a, b, ..]) = accounts(backend).await;
    let pers = mgr.get_persistence_handler();
    ended_pairs::on_ended(pers, &RETENTION, a, b, NOW - DAY)
        .await
        .unwrap();
    ended_pairs::on_ended(pers, &RETENTION, b, a, NOW)
        .await
        .unwrap();
    let of_a = ended_pairs::of(pers, &RETENTION, a, NOW).await.unwrap();
    assert_eq!(of_a, [ended(b, EndedBy::Peer, NOW)]);
}

async fn only_what_the_retention_allows_is_kept(backend: BackendType) {
    let (mgr, [a, b, c, d]) = accounts(backend).await;
    let pers = mgr.get_persistence_handler();
    ended_pairs::on_ended(pers, &RETENTION, a, b, NOW - 3 * DAY)
        .await
        .unwrap();
    ended_pairs::on_ended(pers, &RETENTION, a, c, NOW - 2 * DAY)
        .await
        .unwrap();
    ended_pairs::on_ended(pers, &RETENTION, d, a, NOW - DAY)
        .await
        .unwrap();
    let of_a = ended_pairs::of(pers, &RETENTION, a, NOW).await.unwrap();
    let expected = [
        ended(d, EndedBy::Peer, NOW - DAY),
        ended(c, EndedBy::ThisAccount, NOW - 2 * DAY),
    ];
    assert_eq!(of_a, expected);
    let later = ended_pairs::of(pers, &RETENTION, a, NOW + 28 * DAY + DAY / 2)
        .await
        .unwrap();
    assert_eq!(later, expected[..1]);
    let removed = pers
        .get_byte_map_values_by_key(a, 0, "ended_pairs")
        .await
        .unwrap();
    assert_eq!(removed.len(), 1, "a record past the retention stays stored");
}

async fn all(backend: impl Fn() -> BackendType) {
    each_side_is_kept(backend()).await;
    a_pair_ended_again_is_one_record(backend()).await;
    only_what_the_retention_allows_is_kept(backend()).await;
}

#[tokio::test]
async fn in_memory() {
    all(|| BackendType::InMemory).await;
}

#[tokio::test]
async fn on_files() {
    all(|| file_backend(&fresh_dir("ended_pairs"))).await;
}

#[tokio::test]
async fn on_the_hosts_sql() {
    all(|| BackendType::HostSql(SqliteHost::handle())).await;
}

#[cfg(all(feature = "sql", not(coverage)))]
#[tokio::test]
async fn on_sql() {
    all(|| {
        let db = fresh_dir("ended_pairs_sql").with_extension("db");
        BackendType::new(format!("sqlite://{}?mode=rwc", db.display())).unwrap()
    })
    .await;
}
