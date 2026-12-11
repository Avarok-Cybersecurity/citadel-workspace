//! A wake nobody takes is deposited once: the agent's TTL (ilm/wake.rs `WAKE_TTL_MS`) runs out in
//! the sender's outbox, which then sends only the wake's tombstone, never the wake again. One wake
//! per batch, no retries (the owner's rule), against a server that keeps a deposit as long as the
//! tenant's does.

use super::outbox_store::KvOutboxStore;
use super::outbox_store_tests::{Node, LIMITS};
use super::server_path_tests::{connect, dev, local, Sessions, TestService, MAX_KEY_BYTES};
use crate::kernel::conversations::kv::MemoryKv;
use crate::kernel::ilm::wake::{WAKE_BODY, WAKE_TTL_MS};
use citadel_multipath::memory::MemMailbox;
use citadel_multipath::memory::{key_of, AnyKey, MemAccountState, MemClock, MemCrypto, MemEnv};
use citadel_multipath::messenger::{Messenger, SendOpts};
use citadel_multipath::path::Held;
use citadel_multipath::server::{MailboxLimits, MailboxStore, NoDepositNotifier, Quota, Service};
use citadel_multipath::wire::Kind;
use citadel_multipath::{Cid, Cursor, Ttl};
use std::collections::BTreeSet;
use std::rc::Rc;
use std::sync::Arc;

pub(super) const HOUR_MS: u64 = 60 * 60 * 1000;
/// As kernel.toml and the tenant's provisioning: a server keeps a deposit at most a day.
pub(super) const SERVER_KEEPS_MS: u64 = 24 * HOUR_MS;

/// Test values: room far above one wake and its tombstone.
pub(super) fn server(clock: MemClock) -> Rc<TestService> {
    let quota = Quota {
        device_items: 64,
        device_bytes: 1 << 20,
        total_items: 1 << 10,
        total_bytes: 1 << 24,
    };
    Rc::new(Service {
        store: MemMailbox::new(quota),
        router: Sessions::default(),
        notifier: NoDepositNotifier,
        verifier: AnyKey,
        clock,
        limits: MailboxLimits {
            max_ttl_ms: SERVER_KEEPS_MS,
            max_key_bytes: MAX_KEY_BYTES,
            max_take: 64,
            quota,
        },
    })
}

/// Bob signs up and his phone sleeps, never to come back; Alice, on `clock`, sends him a wake as
/// the agent does (ilm/wake_io.rs: `WAKE_BODY` with `WAKE_TTL_MS`).
pub(super) async fn alice_woke_sleeping_bob(server: &Rc<TestService>, clock: &MemClock) -> Node {
    let mut bob = connect(server, dev(2));
    bob.publish(key_of(dev(2))).await.expect("publish");
    drop(bob);
    tokio::task::yield_now().await;
    let mut path = connect(server, dev(1));
    path.publish(key_of(dev(1))).await.expect("publish");
    let mut alice: Node = Messenger::open(
        LIMITS,
        path,
        MemAccountState::default(),
        MemCrypto(dev(1)),
        MemEnv::new(clock.clone(), 1),
        KvOutboxStore(Arc::new(MemoryKv::default())),
    )
    .await
    .expect("alice");
    let opts = SendOpts {
        ttl: Some(Ttl(WAKE_TTL_MS)),
    };
    alice.send(Cid(2), WAKE_BODY, opts).await.expect("sent");
    alice
}

/// The cursors in Bob's mailbox now holding Alice's wake, and whether its tombstone is there.
async fn in_bobs_box(server: &TestService) -> (BTreeSet<Cursor>, bool) {
    let batch = server
        .store
        .take(dev(2), Cursor(0), 64)
        .await
        .expect("take");
    let mut wakes = BTreeSet::new();
    let mut tombstone = false;
    for (cursor, held) in batch.0 {
        if let Held::Envelope(env) = held {
            match env.header.kind {
                Kind::Data => drop(wakes.insert(cursor)),
                Kind::Expired => tombstone = true,
                Kind::Ack => {}
            }
        }
    }
    (wakes, tombstone)
}

// Control: send the wake with no TTL, or one longer than the server keeps a deposit -> the server
// drops it unread after a day and the outbox, still holding it, deposits it again.
#[tokio::test]
async fn a_wake_nobody_takes_is_deposited_once_and_then_only_its_tombstone() {
    local(async {
        let clock = MemClock::default();
        let server = server(clock.clone());
        let mut alice = alice_woke_sleeping_bob(&server, &clock).await;

        let mut ever = BTreeSet::new();
        let mut tombstoned = false;
        for _ in 0..(3 * SERVER_KEEPS_MS / HOUR_MS) {
            let (wakes, tombstone) = in_bobs_box(&server).await;
            ever.extend(wakes);
            tombstoned |= tombstone;
            clock.advance(HOUR_MS);
            let _ = alice.tick().await;
        }
        assert_eq!(ever.len(), 1, "the wake was deposited again: {ever:?}");
        assert!(tombstoned, "its tombstone took its place");
        assert_eq!(alice.pending(), 1, "only the tombstone waits for Bob");
    })
    .await;
}
