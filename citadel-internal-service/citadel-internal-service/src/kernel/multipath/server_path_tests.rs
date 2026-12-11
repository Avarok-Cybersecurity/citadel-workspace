//! `C2sServerPath` against the real server service, over in-process channels
//! standing in for the C2S channel (the SDK-level proof is in
//! tests/a_device_offline_receives_its_mailbox.rs).

use super::tests::{linked, Link};
use super::{C2sError, C2sServerPath, IoSleeper, RateLimitBackoff};
use citadel_multipath::memory::{key_of, MemClock, MemCrypto};
use citadel_multipath::memory::{AnyKey, MemMailbox};
use citadel_multipath::path::{Directory, ForwardOutcome, Forwarder, Mailbox};
use citadel_multipath::server::{
    MailboxLimits, NoDepositNotifier, Quota, QuotaKind, Refusal, Service, StoreError,
};
use citadel_multipath::{Cid, Cursor, DeviceId, Frame, FrameLink, LinkError};
use std::rc::Rc;

#[path = "server_path_router_tests.rs"]
mod router;
pub(super) use router::Sessions;

/// Test values: no test here is rate limited except the one that says so.
pub(super) const TEST_BACKOFF: RateLimitBackoff = RateLimitBackoff {
    first_ms: 1,
    max_ms: 4,
    attempts: 3,
};

/// As kernel.toml and the tenant config: an ML-KEM-768 mailbox key is at most 9851 bytes
/// (`mailbox_key`); 16 KiB leaves room for certificates.
pub(super) const MAX_KEY_BYTES: u64 = 16_384;

pub(super) type TestService = Service<MemMailbox, Sessions, NoDepositNotifier, MemClock, AnyKey>;

/// Test values: one cap low enough for the quota case to reach.
pub(super) fn service(device_items: u64) -> Rc<TestService> {
    let quota = Quota {
        device_items,
        device_bytes: 1 << 20,
        total_items: 1 << 16,
        total_bytes: 1 << 24,
    };
    Rc::new(Service {
        store: MemMailbox::new(quota),
        router: Sessions::default(),
        notifier: NoDepositNotifier,
        // Delivery is on trial here, not whose key it is: the server's key check is
        // citadel-multipath's server_publish and the SDK's PublishedMailboxKey tests.
        verifier: AnyKey,
        clock: MemClock::default(),
        limits: MailboxLimits {
            max_ttl_ms: 60_000,
            max_key_bytes: MAX_KEY_BYTES,
            max_take: 64,
            quota,
        },
    })
}

pub(super) fn dev(cid: u64) -> DeviceId {
    DeviceId {
        cid: Cid(cid),
        device: [0; 16],
    }
}

/// Connect `device`: its server side answers on a local task until the
/// client side is dropped. Returns the device's `ServerPath`.
pub(super) fn connect(
    server: &Rc<TestService>,
    device: DeviceId,
) -> C2sServerPath<Link, IoSleeper> {
    connect_with_health(server, device).0
}

/// `connect`, and the link's health, which a test can turn down.
pub(super) fn connect_with_health(
    server: &Rc<TestService>,
    device: DeviceId,
) -> (C2sServerPath<Link, IoSleeper>, super::tests::Health) {
    let (client, mut at_server, health) = linked();
    let (tx, mut rx) = futures::channel::mpsc::unbounded::<Vec<u8>>();
    server.router.0.borrow_mut().insert(device, tx);
    let server = server.clone();
    tokio::task::spawn_local(async move {
        loop {
            tokio::select! {
                frame = at_server.recv() => {
                    let Ok(frame) = frame else { break };
                    if let Some(reply) = server.handle(device, &frame.0).await {
                        at_server.send(Frame(reply)).await.expect("reply");
                    }
                }
                Some(out) = futures::StreamExt::next(&mut rx) => {
                    at_server.send(Frame(out)).await.expect("forward");
                }
            }
        }
        server.router.0.borrow_mut().remove(&device);
    });
    (C2sServerPath::new(client, TEST_BACKOFF, IoSleeper), health)
}

pub(super) async fn local<F: std::future::Future<Output = ()>>(test: F) {
    tokio::task::LocalSet::new().run_until(test).await
}

#[tokio::test]
async fn every_server_operation_is_answered_by_the_server() {
    local(async {
        let server = service(100);
        let mut bob = connect(&server, dev(2));
        bob.publish(key_of(dev(2))).await.expect("published");
        let mut alice = connect(&server, dev(1));
        let set = alice.devices(Cid(2)).await.expect("directory");
        assert_eq!(set.devices.0.len(), 1);
        assert_eq!(set.devices.0[0].key, key_of(dev(2)));
        drop(bob);
        tokio::task::yield_now().await;
        let env = sealed(dev(1), dev(2), 1);
        let deposit = alice.deposit(dev(2), env, None).await.expect("deposit");
        assert_eq!(deposit.pointer.cursor, Cursor(1));
        let mut bob = connect(&server, dev(2));
        let batch = bob.take(Cursor(0), 10).await.expect("take");
        assert_eq!(batch.0.len(), 1);
        bob.ack(Cursor(1)).await.expect("ack");
        assert_eq!(server.store.len(dev(2)), 0);
    })
    .await
}

#[tokio::test]
async fn a_refusal_is_typed_and_not_a_dead_link() {
    local(async {
        let server = service(1);
        connect(&server, dev(2))
            .publish(key_of(dev(2)))
            .await
            .expect("published");
        tokio::task::yield_now().await;
        let mut alice = connect(&server, dev(1));
        alice
            .deposit(dev(2), sealed(dev(1), dev(2), 1), None)
            .await
            .expect("room for one");
        let refused = alice
            .deposit(dev(2), sealed(dev(1), dev(2), 2), None)
            .await
            .expect_err("over quota");
        let expected = StoreError::OverQuota {
            which: QuotaKind::DeviceItems,
            cap: 1,
        };
        assert_eq!(refused, C2sError::Refused(Refusal::Store(expected)));
        assert!(!refused.is_down());
    })
    .await
}

#[tokio::test]
async fn an_envelope_relayed_during_a_call_waits_for_recv() {
    local(async {
        let server = service(100);
        let mut bob = connect(&server, dev(2));
        bob.publish(key_of(dev(2))).await.expect("published");
        let mut alice = connect(&server, dev(1));
        let outcome = alice.forward(dev(2), sealed(dev(1), dev(2), 1)).await;
        assert_eq!(outcome, Ok(ForwardOutcome::Forwarded));
        bob.devices(Cid(1))
            .await
            .expect("a call while the relay is in flight");
        let frame = bob.recv().await.expect("kept for recv");
        let env = citadel_multipath::wire::SealedEnvelope::from_frame(&frame).expect("envelope");
        assert_eq!(env.header.seq.0, 1);
    })
    .await
}

#[tokio::test]
async fn a_reply_to_another_call_is_not_taken_for_this_one() {
    use citadel_multipath::server::{Answer, ServerFrame};
    let (client, mut server, _) = linked();
    let mut path = C2sServerPath::new(client, TEST_BACKOFF, IoSleeper);
    let answering = async {
        let frame = server.recv().await.expect("the request");
        let Ok(ServerFrame::Request { id, .. }) = ServerFrame::decode(&frame.0) else {
            panic!("not a request");
        };
        let stale = ServerFrame::Reply {
            id: id + 100,
            answer: Ok(Answer::Acked),
        };
        let ours = ServerFrame::Reply {
            id,
            answer: Err(Refusal::Malformed),
        };
        server.send(Frame(stale.encode())).await.expect("stale");
        server.send(Frame(ours.encode())).await.expect("ours");
    };
    let (asked, ()) = futures::join!(path.ack(Cursor(1)), answering);
    assert_eq!(asked, Err(C2sError::Refused(Refusal::Malformed)));
}

/// The adapter and the server service together are a conforming `Mailbox`.
#[tokio::test]
async fn the_c2s_path_is_a_conforming_mailbox() {
    use citadel_multipath::conformance::mailbox::{full_suite, Fresh};
    use citadel_multipath::server::MailboxStore;
    local(full_suite(|| {
        let server = service(8);
        let published =
            futures::FutureExt::now_or_never(server.store.publish(dev(2), key_of(dev(2))));
        published.expect("in memory, at once").expect("publish");
        let clock = server.clock.clone();
        Fresh {
            sender: connect(&server, dev(1)),
            owner: connect(&server, dev(2)),
            from: dev(1),
            to: dev(2),
            advance: Box::new(move |ms| clock.advance(ms)),
            max_ttl_ms: server.limits.max_ttl_ms,
            device_items: 8,
        }
    }))
    .await;
}

pub(super) fn sealed(
    from: DeviceId,
    to: DeviceId,
    n: u8,
) -> citadel_multipath::wire::SealedEnvelope {
    use citadel_multipath::state::DeviceCrypto;
    use citadel_multipath::wire::{Header, Kind};
    let header = Header {
        id: citadel_multipath::MessageId([n; 16]),
        from_device: from,
        to_device: to,
        seq: citadel_multipath::Seq(n as u64),
        kind: Kind::Data,
        ttl: None,
    };
    MemCrypto(from)
        .seal_for(&key_of(to), header, &[n])
        .expect("seal")
}
