//! The wake path needs only the device's mailbox: it takes, keeps and acks the mailbox, and
//! owes the senders their acks until a path that can reach them flushes. Expiry receipts
//! hold the mailbox until the caller has kept them.

mod common;

use citadel_multipath::memory::{
    MemAccountState, MemDeviceMailbox, MemEnv, MemLink, MemOutboxStore,
};
use citadel_multipath::messenger::{Instruction, Messenger, Notice, SendOpts};
use citadel_multipath::{Cid, Cursor, Instant, LinkHealth, Ttl};
use common::crypto::TestCrypto;
use common::{dev, World, LIMITS, MAX_TTL_MS};
use futures::executor::block_on;

/// A device woken with nothing but its mailbox: no link, no directory, no forwarding.
type Woken =
    Messenger<MemDeviceMailbox, MemLink, MemAccountState, TestCrypto, MemEnv, MemOutboxStore>;

fn woken(w: &mut World, device: citadel_multipath::DeviceId) -> Woken {
    let mailbox = w
        .server
        .mailbox()
        .for_device(device, w.clock.clone(), MAX_TTL_MS);
    let account = w.accounts.entry(device.cid).or_default().clone();
    let store = w.stores.entry(device).or_default().clone();
    // A stream number no node in the world uses, so its message ids are its own.
    let env = MemEnv::new(w.clock.clone(), 1_000);
    block_on(Messenger::open(
        LIMITS,
        mailbox,
        account,
        TestCrypto(device),
        env,
        store,
    ))
    .expect("open")
}

fn fetch() -> Vec<u8> {
    Notice {
        instruction: Instruction::Fetch { up_to: Cursor(1) },
        preview: None,
    }
    .encode()
}

#[test]
fn a_mailbox_only_wake_keeps_what_it_took_and_the_sender_is_acked_later() {
    let (alice, bob) = (dev(1, 0), dev(2, 0));
    let mut w = World::new();
    w.add(alice);
    w.add(bob);
    w.set_server(bob, LinkHealth::Down { since: Instant(0) });
    let send = w
        .nodes
        .get_mut(&alice)
        .unwrap()
        .send(Cid(2), b"wake", SendOpts { ttl: None });
    block_on(send).expect("send");
    assert_eq!(w.server.mailbox_len(bob), 1);

    let mut waking = woken(&mut w, bob);
    let sealed = TestCrypto::seal_notice(bob, &fetch());
    let (_, inbound) = block_on(waking.on_notice(&sealed)).expect("on_notice");
    assert_eq!(inbound.received.len(), 1);
    assert_eq!(w.server.mailbox_len(bob), 1, "not acked before it is kept");
    block_on(waking.keep(&inbound.received)).expect("keep");
    assert_eq!(
        w.server.mailbox_len(bob),
        0,
        "kept, so the mailbox is acked"
    );
    w.pump();
    assert_eq!(
        w.nodes[&alice].pending(),
        1,
        "the sender's ack is owed, not sent"
    );
    drop(waking);

    w.set_server(bob, LinkHealth::Up { rtt_ms: 1 });
    w.restart(bob);
    w.clock.advance(LIMITS.retry.max_ms);
    w.tick_all();
    w.pump();
    assert_eq!(
        w.nodes[&alice].pending(),
        0,
        "the owed ack, durable in the account, went out"
    );
    assert!(w.bodies(bob).is_empty(), "and not handed up twice");
}

#[test]
fn an_expiry_receipt_holds_the_mailbox_until_it_is_kept() {
    let (alice, bob) = (dev(1, 0), dev(2, 0));
    let mut w = World::new();
    w.add(alice);
    w.add(bob);
    w.set_server(bob, LinkHealth::Down { since: Instant(0) });
    let opts = SendOpts { ttl: Some(Ttl(10)) };
    let send = w.nodes.get_mut(&alice).unwrap().send(Cid(2), b"late", opts);
    block_on(send).expect("send");
    w.clock.advance(11);

    let node = w.nodes.get_mut(&alice).unwrap();
    let inbound = block_on(node.fetch_mailbox()).expect("fetch");
    assert_eq!(inbound.expired.len(), 1);
    assert_eq!(
        w.server.mailbox_len(alice),
        1,
        "held until the receipt is kept"
    );
    let node = w.nodes.get_mut(&alice).unwrap();
    block_on(node.keep_expired(&inbound.expired)).expect("keep");
    assert_eq!(w.server.mailbox_len(alice), 0);
}
