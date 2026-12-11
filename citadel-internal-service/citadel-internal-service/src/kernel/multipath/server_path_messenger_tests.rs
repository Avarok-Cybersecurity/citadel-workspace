//! The messenger over `C2sServerPath` and the real server service: the wake
//! path takes, commits, then acks.

use super::server_path_tests::{connect, dev, local, service};
use super::tests::Link;
use super::C2sServerPath;
use citadel_multipath::memory::{
    key_of, MemAccountState, MemClock, MemCrypto, MemEnv, MemLink, MemOutboxStore,
};
use citadel_multipath::messenger::{Limits, Messenger, SendOpts};
use citadel_multipath::outbox::RetryPolicy;
use citadel_multipath::Cid;
use citadel_multipath::DeviceId;

type Node = Messenger<
    C2sServerPath<Link, super::IoSleeper>,
    MemLink,
    MemAccountState,
    MemCrypto,
    MemEnv,
    MemOutboxStore,
>;

/// Test values for the messenger: retries far apart, caps far above use.
const LIMITS: Limits = Limits {
    retry: RetryPolicy {
        first_ms: 60_000,
        max_ms: 60_000,
    },
    outbox_cap: 1024,
    max_recipients: 64,
    outbox_bytes_cap: 1 << 24,
    inbox_cap: 1024,
    take_batch: 2,
    commit_attempts: 8,
};

async fn open(
    path: C2sServerPath<Link, super::IoSleeper>,
    me: DeviceId,
    account: &MemAccountState,
    store: &MemOutboxStore,
    stream: u32,
) -> Node {
    let env = MemEnv::new(MemClock::default(), stream);
    Messenger::open(
        LIMITS,
        path,
        account.clone(),
        MemCrypto(me),
        env,
        store.clone(),
    )
    .await
    .expect("open")
}

#[tokio::test]
async fn an_offline_device_gets_everything_once_in_order_and_a_crash_before_commit_redelivers() {
    local(async {
        let server = service(100);
        let (bob_account, bob_store) = (MemAccountState::default(), MemOutboxStore::default());
        let mut path = connect(&server, dev(2));
        path.publish(key_of(dev(2)))
            .await
            .expect("bob publishes, then sleeps");
        drop(path);
        tokio::task::yield_now().await;
        let alice_path = connect(&server, dev(1));
        let mut alice = open(
            alice_path,
            dev(1),
            &MemAccountState::default(),
            &MemOutboxStore::default(),
            1,
        )
        .await;
        for body in [b"one", b"two", b"thr"] {
            alice
                .send(Cid(2), body, SendOpts { ttl: None })
                .await
                .expect("send");
        }
        assert_eq!(
            server.store.len(dev(2)),
            3,
            "bob was offline: all deposited"
        );

        let mut bob = open(
            connect(&server, dev(2)),
            dev(2),
            &bob_account,
            &bob_store,
            2,
        )
        .await;
        let taken = bob.fetch_mailbox().await.expect("take");
        let bodies: Vec<_> = taken.received.iter().map(|r| r.body.clone()).collect();
        assert_eq!(bodies, [b"one".to_vec(), b"two".to_vec(), b"thr".to_vec()]);
        drop(bob); // crash: taken, never committed
        tokio::task::yield_now().await;
        assert_eq!(server.store.len(dev(2)), 3, "nothing acked before commit");

        let mut bob = open(
            connect(&server, dev(2)),
            dev(2),
            &bob_account,
            &bob_store,
            3,
        )
        .await;
        let again = bob.fetch_mailbox().await.expect("take again");
        let seqs: Vec<u64> = again.received.iter().map(|r| r.seq.0).collect();
        assert_eq!(seqs, [1, 2, 3], "re-delivered, once each, in order");
        bob.commit(&again.received).await.expect("commit");
        assert_eq!(server.store.len(dev(2)), 0, "acked after commit");
        let after = bob.fetch_mailbox().await.expect("take after ack");
        assert!(after.received.is_empty(), "nothing is delivered twice");
    })
    .await
}
