//! Is the Direct path no slower than today's?
//!
//! Today a direct message is ILM over the peer channel. Both sides run here on
//! in-memory transports, so what is measured is each protocol's own cost per
//! message, with the network taken out:
//!
//! * `today_ilm`: ILM `send_to` until the message reaches the recipient's
//!   delivery channel (its ack is not waited for).
//! * `messenger_direct`: `Messenger::send` over an up peer path, the
//!   recipient's `on_frame` and `commit`, and the sender absorbing the ack:
//!   the full round, so it is charged more work than the baseline.
//! * `messenger_send_only` against `raw_link_send`: what the messenger adds in
//!   front of the transport on the sending side.

#[path = "../tests/common/crypto.rs"]
#[allow(dead_code)]
mod crypto;

use citadel_io::tokio;
use citadel_multipath::memory::{
    pair, MemAccountState, MemClock, MemEnv, MemLink, MemOutboxStore, MemServer, MemServerPath,
};
use citadel_multipath::messenger::{Limits, Messenger, SendOpts};
use citadel_multipath::outbox::RetryPolicy;
use citadel_multipath::server::{MailboxLimits, Quota};
use citadel_multipath::{Cid, DeviceId, Frame, FrameLink, PathId};
use criterion::{criterion_group, criterion_main, BatchSize, Criterion};
use crypto::{key_of, TestCrypto};
use futures::executor::block_on;
use intersession_layer_messaging::testing::{
    test_queues, InMemoryBackend, InMemoryNetwork, TestMessage,
};
use intersession_layer_messaging::{IlmOptions, ILM};
use std::hint::black_box;
use std::time::{Duration, Instant};

type Node = Messenger<MemServerPath, MemLink, MemAccountState, TestCrypto, MemEnv, MemOutboxStore>;

const PAYLOAD: &[u8] = &[0x42; 256];
const A: DeviceId = DeviceId {
    cid: Cid(1),
    device: [0; 16],
};
const B: DeviceId = DeviceId {
    cid: Cid(2),
    device: [0; 16],
};
/// Bench values: the outbox never fills and no retry fires during a run.
const LIMITS: Limits = Limits {
    retry: RetryPolicy {
        first_ms: 60_000,
        max_ms: 60_000,
    },
    outbox_cap: 1 << 20,
    max_recipients: 1024,
    outbox_bytes_cap: 1 << 40,
    inbox_cap: 1 << 20,
    take_batch: 16,
    commit_attempts: 8,
};

/// Bench values: the mailbox is never used on the direct path.
const MAILBOX: MailboxLimits = MailboxLimits {
    max_ttl_ms: 60_000,
    max_key_bytes: 8192,
    max_take: 16,
    quota: Quota {
        device_items: 1 << 20,
        device_bytes: 1 << 30,
        total_items: 1 << 20,
        total_bytes: 1 << 30,
    },
};

fn two_nodes() -> (Node, Node) {
    let clock = MemClock::default();
    let server = MemServer::new(MAILBOX, clock.clone());
    let open = |d: DeviceId, stream| {
        let path = server.register(d, key_of(d));
        let env = MemEnv::new(clock.clone(), stream);
        block_on(Messenger::open(
            LIMITS,
            path,
            MemAccountState::default(),
            TestCrypto(d),
            env,
            MemOutboxStore::default(),
        ))
        .unwrap()
    };
    let (mut alice, mut bob) = (open(A, 1), open(B, 2));
    let (at_a, at_b, _) = pair(A, B);
    alice.add_peer(at_a);
    bob.add_peer(at_b);
    block_on(alice.refresh_directory(Cid(2)));
    block_on(bob.refresh_directory(Cid(1)));
    (alice, bob)
}

fn one_round(alice: &mut Node, bob: &mut Node) {
    block_on(async {
        alice
            .send(Cid(2), PAYLOAD, SendOpts { ttl: None })
            .await
            .unwrap();
        let frame = bob.peer_mut(A).unwrap().try_recv().unwrap();
        let got = bob.on_frame(PathId::Peer(A), frame).await.unwrap();
        bob.commit(&got.received).await.unwrap();
        let ack = alice.peer_mut(B).unwrap().try_recv().unwrap();
        let done = alice.on_frame(PathId::Peer(B), ack).await.unwrap();
        black_box(done);
    });
}

fn bench(c: &mut Criterion) {
    let mut group = c.benchmark_group("direct_path");
    group.measurement_time(Duration::from_secs(5));

    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap();
    let (alice, mut bob_rx) = rt.block_on(async {
        let network = InMemoryNetwork::<TestMessage>::new();
        let (alice_wire, bob_wire) = (network.add_peer(1).await, network.add_peer(2).await);
        let (alice_tx, _alice_rx) = tokio::sync::mpsc::unbounded_channel::<TestMessage>();
        let (bob_tx, bob_rx) = tokio::sync::mpsc::unbounded_channel::<TestMessage>();
        let alice = ILM::new(
            InMemoryBackend::new(),
            alice_tx,
            alice_wire,
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();
        let bob = ILM::new(
            InMemoryBackend::new(),
            bob_tx,
            bob_wire,
            IlmOptions::LEGACY,
            test_queues(),
        )
        .await
        .unwrap();
        std::mem::forget(bob);
        (alice, bob_rx)
    });
    group.bench_function("today_ilm", |b| {
        b.iter_custom(|iters| {
            rt.block_on(async {
                let start = Instant::now();
                for _ in 0..iters {
                    alice.send_to(2, PAYLOAD.to_vec()).await.unwrap();
                    black_box(bob_rx.recv().await.unwrap());
                }
                start.elapsed()
            })
        })
    });

    let (mut alice_m, mut bob_m) = two_nodes();
    group.bench_function("messenger_direct", |b| {
        b.iter(|| one_round(&mut alice_m, &mut bob_m))
    });

    // Fresh nodes per batch: without the recipient's acks the outbox would
    // grow past its cap over a run.
    group.bench_function("messenger_send_only", |b| {
        b.iter_batched(
            two_nodes,
            |(mut alice, mut bob)| {
                block_on(alice.send(Cid(2), PAYLOAD, SendOpts { ttl: None })).unwrap();
                black_box(bob.peer_mut(A).unwrap().try_recv());
                (alice, bob)
            },
            BatchSize::SmallInput,
        )
    });

    let (mut raw_a, mut raw_b, _) = pair(A, B);
    group.bench_function("raw_link_send", |b| {
        b.iter(|| {
            block_on(raw_a.send(Frame(PAYLOAD.to_vec()))).unwrap();
            black_box(raw_b.try_recv());
        })
    });
    group.finish();
}

criterion_group!(benches, bench);
criterion_main!(benches);
