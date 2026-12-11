//! The durable outbox over a LocalDB-shaped store: rows by device and seq, nothing dropped, and
//! a send the process died in the middle of goes out after the restart, exactly once.

use super::outbox_store::KvOutboxStore;
use super::server_path_tests::{connect, connect_with_health, dev, local, service};
use crate::kernel::conversations::kv::{ConversationKv, MemoryKv};
use citadel_multipath::memory::{key_of, MemAccountState, MemClock, MemCrypto, MemEnv};
use citadel_multipath::messenger::{Limits, Messenger, SendOpts};
use citadel_multipath::outbox::{OutboxEntry, OutboxStore, RetryPolicy};
use citadel_multipath::wire::{Header, Kind, SealedEnvelope};
use citadel_multipath::{Cid, DeviceId, Instant, LinkHealth, MessageId, Seq};
use std::sync::Arc;

fn entry(to: DeviceId, seq: u64) -> OutboxEntry {
    let header = Header {
        id: MessageId([seq as u8; 16]),
        from_device: dev(1),
        to_device: to,
        seq: Seq(seq),
        kind: Kind::Data,
        ttl: None,
    };
    OutboxEntry {
        env: SealedEnvelope {
            header,
            ct: vec![seq as u8; 3],
        },
        expiry: None,
        next_try: Instant(5),
        attempts: 1,
        weight: 3,
    }
}

fn store() -> (KvOutboxStore, Arc<MemoryKv>) {
    let kv = Arc::new(MemoryKv::default());
    (KvOutboxStore(kv.clone()), kv)
}

#[tokio::test]
async fn rows_list_in_seq_order_and_an_ack_retires_only_its_devices_rows() {
    let (outbox, kv) = store();
    for seq in [10, 2, 1] {
        outbox.put(&entry(dev(2), seq)).await.unwrap();
    }
    outbox.put(&entry(dev(3), 1)).await.unwrap();
    kv.set("someone-elses-key", vec![1]).await.unwrap();
    let listed: Vec<_> = outbox
        .list()
        .await
        .unwrap()
        .iter()
        .map(|e| e.key())
        .collect();
    assert_eq!(
        listed,
        [
            (dev(2), Seq(1)),
            (dev(2), Seq(2)),
            (dev(2), Seq(10)),
            (dev(3), Seq(1))
        ]
    );

    outbox.remove_up_to(dev(2), Seq(2)).await.unwrap();
    outbox.remove(dev(3), Seq(1)).await.unwrap();
    assert_eq!(outbox.list().await.unwrap(), vec![entry(dev(2), 10)]);
    assert!(kv.get("someone-elses-key").await.unwrap().is_some());
}

#[tokio::test]
async fn a_row_that_does_not_decode_or_is_filed_wrongly_fails_the_listing() {
    let (outbox, kv) = store();
    outbox.put(&entry(dev(2), 1)).await.unwrap();
    let key = kv.keys().await.unwrap().remove(0);
    kv.set(&key, vec![1, 0xff]).await.unwrap();
    assert!(outbox.list().await.is_err(), "never silently dropped");

    let (outbox, kv) = store();
    outbox.put(&entry(dev(2), 1)).await.unwrap();
    let key = kv.keys().await.unwrap().remove(0);
    kv.set(&key, entry(dev(2), 7).to_row()).await.unwrap();
    assert!(outbox.list().await.is_err(), "a row under another key");
}

/// Test values: retries an hour apart, so only a restart or a reconnect sends again.
pub(super) const LIMITS: Limits = Limits {
    retry: RetryPolicy {
        first_ms: 3_600_000,
        max_ms: 3_600_000,
    },
    outbox_cap: 64,
    max_recipients: 64,
    outbox_bytes_cap: 1 << 16,
    inbox_cap: 64,
    take_batch: 8,
    commit_attempts: 8,
};

pub(super) type Node = Messenger<
    super::C2sServerPath<super::tests::Link, super::IoSleeper>,
    citadel_multipath::memory::MemLink,
    MemAccountState,
    MemCrypto,
    MemEnv,
    KvOutboxStore,
>;

async fn open(
    path: super::C2sServerPath<super::tests::Link, super::IoSleeper>,
    me: DeviceId,
    account: &MemAccountState,
    kv: &Arc<MemoryKv>,
    stream: u32,
) -> Node {
    let env = MemEnv::new(MemClock::default(), stream);
    Messenger::open(
        LIMITS,
        path,
        account.clone(),
        MemCrypto(me),
        env,
        KvOutboxStore(kv.clone()),
    )
    .await
    .expect("open")
}

#[tokio::test]
async fn a_send_the_process_died_in_goes_out_after_the_restart_exactly_once() {
    local(async {
        let server = service(100);
        let mut bob_path = connect(&server, dev(2));
        bob_path.publish(key_of(dev(2))).await.expect("publish");
        drop(bob_path); // bob sleeps: everything goes to his mailbox
        tokio::task::yield_now().await;
        let (alice_account, kv) = (MemAccountState::default(), Arc::new(MemoryKv::default()));
        let (path, health) = connect_with_health(&server, dev(1));
        let mut alice = open(path, dev(1), &alice_account, &kv, 1).await;
        let _ = alice.send(Cid(2), b"first", SendOpts { ttl: None }).await;
        assert_eq!(server.store.len(dev(2)), 1);
        assert!(alice.tick().await.is_empty(), "backed off for an hour");
        alice.server_reconnected();
        assert_eq!(
            alice.tick().await.len(),
            1,
            "a reconnect sends it again now"
        );

        health.0.set(LinkHealth::Down { since: Instant(0) });
        let _ = alice.send(Cid(2), b"second", SendOpts { ttl: None }).await;
        assert_eq!(server.store.len(dev(2)), 1, "the link died mid-send");
        drop(alice); // the process dies
        tokio::task::yield_now().await;

        let mut alice = open(connect(&server, dev(1)), dev(1), &alice_account, &kv, 2).await;
        assert_eq!(alice.pending(), 2, "both rows survived the restart");
        let retried = alice.tick().await.len();
        assert_eq!(retried, 2, "the restart sends both again at once");
        let _ = alice.tick().await;
        assert_eq!(server.store.len(dev(2)), 2, "retried, and stored only once");

        let mut bob: Node = Messenger::open(
            LIMITS,
            connect(&server, dev(2)),
            MemAccountState::default(),
            MemCrypto(dev(2)),
            MemEnv::new(MemClock::default(), 3),
            KvOutboxStore(Arc::new(MemoryKv::default())),
        )
        .await
        .expect("bob");
        let taken = bob.fetch_mailbox().await.expect("take");
        let bodies: Vec<_> = taken.received.iter().map(|r| r.body.clone()).collect();
        assert_eq!(bodies, [b"first".to_vec(), b"second".to_vec()]);
    })
    .await
}

#[tokio::test]
async fn a_send_past_the_byte_cap_is_refused_before_any_seq_is_minted() {
    use citadel_multipath::messenger::SendError;
    use citadel_multipath::outbox::OutboxRefusal;
    local(async {
        let server = service(100);
        let mut bob_path = connect(&server, dev(2));
        bob_path.publish(key_of(dev(2))).await.expect("publish");
        drop(bob_path);
        tokio::task::yield_now().await;
        let (account, kv) = (MemAccountState::default(), Arc::new(MemoryKv::default()));
        let mut alice = open(connect(&server, dev(1)), dev(1), &account, &kv, 1).await;
        let too_big = vec![0u8; LIMITS.outbox_bytes_cap as usize + 1];
        let refused = alice.send(Cid(2), &too_big, SendOpts { ttl: None }).await;
        assert_eq!(
            refused.map(|_| ()),
            Err(SendError::Outbox(OutboxRefusal::BytesFull {
                cap: LIMITS.outbox_bytes_cap
            }))
        );
        assert_eq!((alice.pending(), server.store.len(dev(2))), (0, 0));
        let sent = alice.send(Cid(2), b"fits", SendOpts { ttl: None }).await;
        assert!(sent.is_ok(), "{sent:?}");

        let mut bob = open(
            connect(&server, dev(2)),
            dev(2),
            &MemAccountState::default(),
            &Arc::new(MemoryKv::default()),
            2,
        )
        .await;
        let taken = bob.fetch_mailbox().await.expect("take");
        let seqs: Vec<u64> = taken.received.iter().map(|r| r.seq.0).collect();
        assert_eq!(seqs, [1], "the refused send left no gap");
    })
    .await
}
