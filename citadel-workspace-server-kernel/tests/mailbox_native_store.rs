//! A native server's mailbox (`NativeMailbox`) in its account backend: what was deposited
//! outlives the mailbox that held it (a restart), cursors are never reused, and a crash between
//! two of an operation's writes reads back sound.

mod mailbox_support;

use async_trait::async_trait;
use citadel_multipath::server::StoreError;
use citadel_multipath::{Cursor, Instant};
use citadel_sdk::prelude::StackedRatchet;
use citadel_workspace_server_kernel::kernel::mailbox::kv::MailboxKv;
use citadel_workspace_server_kernel::kernel::mailbox::native::NativeMailbox;
use citadel_workspace_server_kernel::kernel::mailbox::MailboxHost;
use citadel_workspace_server_kernel::kernel::transaction::BackendTransactionManager;
use mailbox_support::{dev, env, key, QUOTA};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

type Backend = BackendTransactionManager<StackedRatchet>;

/// The server's backend, which stops writing after `writes_left` puts, as a process killed
/// between two writes would. The one test double here: a crash cannot be had otherwise.
struct Crashing {
    backend: Arc<Backend>,
    writes_left: AtomicUsize,
}

#[async_trait]
impl MailboxKv for Crashing {
    async fn all(&self) -> Result<Vec<(String, Vec<u8>)>, String> {
        self.backend.all().await
    }

    async fn put(&self, key: String, value: Vec<u8>) -> Result<(), String> {
        let left = self.writes_left.load(Ordering::SeqCst);
        if left == 0 {
            return Err("the process died".into());
        }
        self.writes_left.store(left - 1, Ordering::SeqCst);
        self.backend.put(key, value).await
    }

    async fn remove(&self, key: String) -> Result<(), String> {
        self.backend.remove(key).await
    }
}

fn mailbox(backend: &Arc<Backend>) -> NativeMailbox {
    NativeMailbox::new(backend.clone(), QUOTA)
}

async fn with_bob(backend: &Arc<Backend>) -> NativeMailbox {
    let m = mailbox(backend);
    m.publish("bob", dev(2), key(dev(2)))
        .await
        .expect("publish");
    m
}

const UNTIL: Instant = Instant(1_000);

#[tokio::test]
async fn what_was_deposited_outlives_a_restart_in_order_with_its_cursors() {
    let backend = Arc::new(Backend::new());
    let first = with_bob(&backend).await;
    for n in 1..=3 {
        let to = env(dev(1), dev(2), n);
        first.deposit(dev(2), to, UNTIL).await.expect("deposit");
    }
    first.ack(dev(2), Cursor(1)).await.expect("ack");
    let held = first.take(dev(2), Cursor(0), 10).await.expect("take");
    drop(first);

    let restarted = mailbox(&backend);
    let after = restarted.take(dev(2), Cursor(0), 10).await.expect("take");
    assert_eq!(after, held);
    assert_eq!(after.0.iter().map(|(c, _)| c.0).collect::<Vec<_>>(), [2, 3]);
    let set = restarted.devices(dev(2).cid).await.expect("directory");
    assert_eq!(set, [(dev(2), key(dev(2)))]);
    let next = restarted
        .deposit(dev(2), env(dev(1), dev(2), 4), UNTIL)
        .await;
    assert_eq!(next.expect("deposit").pointer.cursor, Cursor(4));
}

#[tokio::test]
async fn an_emptied_box_never_reuses_a_cursor_after_a_restart() {
    let backend = Arc::new(Backend::new());
    let first = with_bob(&backend).await;
    for n in 1..=2 {
        let to = env(dev(1), dev(2), n);
        first.deposit(dev(2), to, UNTIL).await.expect("deposit");
    }
    first.ack(dev(2), Cursor(2)).await.expect("ack");
    drop(first);
    let rows = backend.all().await.expect("rows");
    assert!(
        rows.iter().all(|(k, _)| !k.starts_with("i/")),
        "an ack deletes the items: {rows:?}"
    );
    let next = mailbox(&backend)
        .deposit(dev(2), env(dev(1), dev(2), 9), UNTIL)
        .await;
    assert_eq!(next.expect("deposit").pointer.cursor, Cursor(3));
}

#[tokio::test]
async fn a_crash_after_the_item_before_its_cursor_neither_loses_it_nor_reuses_the_cursor() {
    let backend = Arc::new(Backend::new());
    drop(with_bob(&backend).await);
    let crashing = Arc::new(Crashing {
        backend: backend.clone(),
        writes_left: AtomicUsize::new(1),
    });
    let dying = NativeMailbox::new(crashing, QUOTA);
    let died = dying.deposit(dev(2), env(dev(1), dev(2), 1), UNTIL).await;
    assert!(died.is_err(), "the cursor's write failed");
    drop(dying);

    let restarted = mailbox(&backend);
    let held = restarted.take(dev(2), Cursor(0), 10).await.expect("take");
    assert_eq!(held.0.len(), 1, "the item that was written is held");
    let next = restarted
        .deposit(dev(2), env(dev(1), dev(2), 2), UNTIL)
        .await;
    assert_eq!(next.expect("deposit").pointer.cursor, Cursor(2));
}

#[tokio::test]
async fn the_mailbox_reads_only_its_own_namespace() {
    let backend = Arc::new(Backend::new());
    backend
        .set_schema_version(3)
        .await
        .expect("a workspace record beside the mailbox");
    let m = with_bob(&backend).await;
    m.deposit(dev(2), env(dev(1), dev(2), 1), UNTIL)
        .await
        .expect("deposit");
    drop(m);
    let held = mailbox(&backend).take(dev(2), Cursor(0), 10).await;
    assert_eq!(held.expect("take").0.len(), 1);
}

#[tokio::test]
async fn a_revoked_device_stays_revoked_after_a_restart() {
    let backend = Arc::new(Backend::new());
    let m = with_bob(&backend).await;
    m.deposit(dev(2), env(dev(1), dev(2), 1), UNTIL)
        .await
        .expect("deposit");
    m.revoke(dev(2)).await.expect("revoke");
    drop(m);
    assert!(
        backend.all().await.expect("rows").is_empty(),
        "no row is left"
    );
    let restarted = mailbox(&backend);
    assert!(restarted
        .devices(dev(2).cid)
        .await
        .expect("directory")
        .is_empty());
    let refused = restarted
        .deposit(dev(2), env(dev(1), dev(2), 2), UNTIL)
        .await;
    assert_eq!(refused, Err(StoreError::UnknownDevice(dev(2))));
}
