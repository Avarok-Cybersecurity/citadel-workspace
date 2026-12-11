//! Each server capability's suite, over every in-memory implementation of it:
//! the full in-memory server, and a mailbox with no link at all.

use citadel_multipath::conformance::{forwarder, mailbox};
use citadel_multipath::memory::{MemClock, MemDeviceMailbox, MemMailbox, MemServer, MemServerPath};
use citadel_multipath::path::DeviceKey;
use citadel_multipath::server::{MailboxLimits, MailboxStore, Quota};
use citadel_multipath::{Cid, DeviceId, Instant, LinkHealth};
use futures::executor::block_on;

const ALICE: DeviceId = DeviceId {
    cid: Cid(1),
    device: [0; 16],
};
const BOB: DeviceId = DeviceId {
    cid: Cid(2),
    device: [0; 16],
};

/// Small on purpose, so the cap check fills a mailbox in a few deposits.
const LIMITS: MailboxLimits = MailboxLimits {
    max_ttl_ms: 60_000,
    max_key_bytes: 64,
    max_take: 64,
    quota: Quota {
        device_items: 8,
        device_bytes: 1 << 20,
        total_items: 64,
        total_bytes: 1 << 22,
    },
};

fn key(n: u8) -> DeviceKey {
    DeviceKey(vec![n; 4])
}

fn fresh<M>(sender: M, owner: M, clock: MemClock) -> mailbox::Fresh<M> {
    mailbox::Fresh {
        sender,
        owner,
        from: ALICE,
        to: BOB,
        advance: Box::new(move |ms| clock.advance(ms)),
        max_ttl_ms: LIMITS.max_ttl_ms,
        device_items: LIMITS.quota.device_items,
    }
}

fn server() -> (MemServer, MemClock) {
    let clock = MemClock::default();
    (MemServer::new(LIMITS, clock.clone()), clock)
}

#[test]
fn the_in_memory_server_is_a_conforming_mailbox() {
    block_on(mailbox::full_suite(|| -> mailbox::Fresh<MemServerPath> {
        let (server, clock) = server();
        fresh(
            server.register(ALICE, key(1)),
            server.register(BOB, key(2)),
            clock,
        )
    }));
}

/// `MemDeviceMailbox` implements `Mailbox` and nothing else: no `FrameLink`,
/// no `Forwarder`, no `Directory`. The suite asks for nothing more.
#[test]
fn a_mailbox_with_no_link_is_a_conforming_mailbox() {
    block_on(mailbox::full_suite(
        || -> mailbox::Fresh<MemDeviceMailbox> {
            let clock = MemClock::default();
            let store = MemMailbox::new(LIMITS.quota);
            // The suite drives this factory inside its own executor; publishing is
            // immediate in memory, so its future is polled once here, not run.
            let published = futures::FutureExt::now_or_never(store.publish(BOB, key(2)));
            published
                .expect("in memory, at once")
                .expect("publish the recipient");
            let sender = store.for_device(ALICE, clock.clone(), LIMITS.max_ttl_ms);
            let owner = store.for_device(BOB, clock.clone(), LIMITS.max_ttl_ms);
            fresh(sender, owner, clock)
        },
    ));
}

#[test]
fn the_in_memory_server_forwards_to_a_connected_device() {
    let (server, _) = server();
    let mut alice = server.register(ALICE, key(1));
    let mut bob = server.register(BOB, key(2));
    block_on(forwarder::forwards_live(&mut alice, ALICE, BOB, &mut bob));
}

#[test]
fn the_in_memory_server_stores_for_an_offline_device() {
    let (server, _) = server();
    let mut alice = server.register(ALICE, key(1));
    let _bob = server.register(BOB, key(2));
    server.set_link(BOB, LinkHealth::Down { since: Instant(0) });
    block_on(forwarder::stores_for_offline(
        &mut alice,
        ALICE,
        BOB,
        || server.register(BOB, key(2)),
    ));
}
