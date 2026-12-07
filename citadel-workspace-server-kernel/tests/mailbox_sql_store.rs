//! The mailbox a Durable Object keeps (`SqlMailbox`) against SQLite, the engine the object's
//! storage runs: what was deposited outlives the store that held it, cursors are never reused,
//! a refused or failed write leaves nothing behind, and expiry and acks delete the rows.

mod mailbox_support;

use citadel_multipath::server::{QuotaKind, StoreError};
use citadel_multipath::{Cursor, Instant};
use citadel_workspace_server_kernel::kernel::mailbox::sql::SqlMailbox;
use mailbox_support::{dev, env, key, Sqlite, QUOTA};
use std::sync::atomic::Ordering;
use std::sync::Arc;

const ITEMS: &str = "SELECT COUNT(*) FROM mailbox_item";

fn store(host: &Arc<Sqlite>) -> SqlMailbox {
    SqlMailbox::new(host.clone(), QUOTA)
}

async fn with_bob(host: &Arc<Sqlite>) -> SqlMailbox {
    let s = store(host);
    s.publish("bob", dev(2), key(dev(2)))
        .await
        .expect("publish");
    s
}

#[tokio::test]
async fn what_was_deposited_outlives_the_store_in_order_with_its_cursors() {
    let host = Arc::new(Sqlite::new());
    let first = with_bob(&host).await;
    for n in 1..=3 {
        first
            .deposit(dev(2), env(dev(1), dev(2), n), Instant(1_000))
            .await
            .expect("deposit");
    }
    first.ack(dev(2), Cursor(1)).await.expect("ack");
    let held = first.take(dev(2), Cursor(0), 10).await.expect("take");
    drop(first);

    let evicted = store(&host);
    assert_eq!(
        evicted.take(dev(2), Cursor(0), 10).await.expect("take"),
        held
    );
    assert_eq!(held.0.iter().map(|(c, _)| c.0).collect::<Vec<_>>(), [2, 3]);
    assert_eq!(
        evicted.user_of(dev(2)).await.expect("user"),
        Some("bob".into())
    );
    assert_eq!(
        evicted.devices(dev(2).cid).await.expect("directory"),
        [(dev(2), key(dev(2)))]
    );
    let next = evicted
        .deposit(dev(2), env(dev(1), dev(2), 4), Instant(1_000))
        .await
        .expect("deposit");
    assert_eq!(next.pointer.cursor, Cursor(4));
}

#[tokio::test]
async fn an_emptied_box_never_reuses_a_cursor_after_eviction() {
    let host = Arc::new(Sqlite::new());
    let first = with_bob(&host).await;
    for n in 1..=2 {
        first
            .deposit(dev(2), env(dev(1), dev(2), n), Instant(1_000))
            .await
            .expect("deposit");
    }
    first.ack(dev(2), Cursor(2)).await.expect("ack");
    assert_eq!(host.count(ITEMS), 0, "an ack deletes the rows");
    drop(first);
    let next = store(&host)
        .deposit(dev(2), env(dev(1), dev(2), 9), Instant(1_000))
        .await;
    assert_eq!(next.expect("deposit").pointer.cursor, Cursor(3));
}

#[tokio::test]
async fn a_deposit_is_idempotent_and_a_refused_one_saves_nothing() {
    let host = Arc::new(Sqlite::new());
    let s = SqlMailbox::new(
        host.clone(),
        mailbox_support::Quota {
            device_items: 1,
            ..QUOTA
        },
    );
    s.publish("bob", dev(2), key(dev(2)))
        .await
        .expect("publish");
    let once = s
        .deposit(dev(2), env(dev(1), dev(2), 1), Instant(1_000))
        .await
        .expect("deposit");
    let twice = s
        .deposit(dev(2), env(dev(1), dev(2), 1), Instant(1_000))
        .await
        .expect("again");
    assert_eq!(once, twice);
    let refused = s
        .deposit(dev(2), env(dev(1), dev(2), 2), Instant(1_000))
        .await;
    assert_eq!(
        refused,
        Err(StoreError::OverQuota {
            which: QuotaKind::DeviceItems,
            cap: 1
        })
    );
    assert_eq!(host.count(ITEMS), 1);
    let unknown = s
        .deposit(dev(7), env(dev(1), dev(7), 3), Instant(1_000))
        .await;
    assert_eq!(unknown, Err(StoreError::UnknownDevice(dev(7))));
}

#[tokio::test]
async fn expiry_deletes_the_rows_and_names_each_sender() {
    let host = Arc::new(Sqlite::new());
    let s = with_bob(&host).await;
    s.deposit(dev(2), env(dev(1), dev(2), 1), Instant(500))
        .await
        .expect("deposit");
    s.deposit(dev(2), env(dev(3), dev(2), 2), Instant(2_000))
        .await
        .expect("deposit");
    let gone = s
        .expire(Instant(1_000), Instant(9_000))
        .await
        .expect("expire");
    assert_eq!(
        gone.iter().map(|e| e.from_device).collect::<Vec<_>>(),
        [dev(1)]
    );
    assert_eq!(host.count(ITEMS), 1);
    drop(s);
    let batch = store(&host)
        .take(dev(2), Cursor(0), 10)
        .await
        .expect("take");
    assert_eq!(batch.0.iter().map(|(c, _)| c.0).collect::<Vec<_>>(), [2]);
}

#[tokio::test]
async fn a_write_the_host_refuses_is_an_error_and_is_not_remembered() {
    let host = Arc::new(Sqlite::new());
    let s = with_bob(&host).await;
    host.fail_writes.store(true, Ordering::SeqCst);
    let failed = s
        .deposit(dev(2), env(dev(1), dev(2), 1), Instant(1_000))
        .await;
    assert!(matches!(failed, Err(StoreError::Io(_))), "{failed:?}");
    host.fail_writes.store(false, Ordering::SeqCst);
    let batch = s.take(dev(2), Cursor(0), 10).await.expect("take");
    assert!(
        batch.0.is_empty(),
        "the store reloaded what was saved: nothing"
    );
    let next = s
        .deposit(dev(2), env(dev(1), dev(2), 1), Instant(1_000))
        .await
        .expect("deposit");
    assert_eq!(
        next.pointer.cursor,
        Cursor(1),
        "the failed deposit's cursor was never saved"
    );
}

#[tokio::test]
async fn a_revoked_device_leaves_no_rows_and_stays_revoked() {
    let host = Arc::new(Sqlite::new());
    let s = with_bob(&host).await;
    s.deposit(dev(2), env(dev(1), dev(2), 1), Instant(1_000))
        .await
        .expect("deposit");
    s.revoke(dev(2)).await.expect("revoke");
    drop(s);
    assert_eq!(host.count(ITEMS), 0);
    assert_eq!(host.count("SELECT COUNT(*) FROM mailbox_device"), 0);
    let evicted = store(&host);
    let refused = evicted
        .deposit(dev(2), env(dev(1), dev(2), 2), Instant(1_000))
        .await;
    assert_eq!(refused, Err(StoreError::UnknownDevice(dev(2))));
}
