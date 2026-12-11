//! The wake path: a sealed notice points into the mailbox; the device opens
//! it, takes what it points at, and acks the mailbox once it has kept it.

mod common;

use citadel_multipath::messenger::{Instruction, Notice, RecvError, SendOpts};
use citadel_multipath::{Cid, Cursor, Instant, LinkHealth};
use common::crypto::TestCrypto;
use common::{dev, World};
use futures::executor::block_on;

fn deposited_for_sleeping_bob() -> World {
    let mut w = World::new();
    w.add(dev(1, 0));
    w.add(dev(2, 0));
    w.set_server(dev(2, 0), LinkHealth::Down { since: Instant(0) });
    let alice = w.nodes.get_mut(&dev(1, 0)).unwrap();
    block_on(alice.send(Cid(2), b"wake up", SendOpts { ttl: None })).expect("send");
    assert_eq!(w.server.mailbox_len(dev(2, 0)), 1);
    w.set_server(dev(2, 0), LinkHealth::Up { rtt_ms: 1 });
    w
}

fn fetch_notice(up_to: u64) -> Vec<u8> {
    Notice {
        instruction: Instruction::Fetch {
            up_to: Cursor(up_to),
        },
        preview: None,
    }
    .encode()
}

#[test]
fn a_fetch_notice_takes_the_mailbox_and_the_mailbox_is_acked_after_commit() {
    let mut w = deposited_for_sleeping_bob();
    let bob = w.nodes.get_mut(&dev(2, 0)).unwrap();
    let sealed = TestCrypto::seal_notice(dev(2, 0), &fetch_notice(1));
    let (notice, inbound) = block_on(bob.on_notice(&sealed)).expect("on_notice");
    assert_eq!(notice.instruction, Instruction::Fetch { up_to: Cursor(1) });
    assert_eq!(inbound.received.len(), 1);
    assert_eq!(inbound.received[0].body, b"wake up".to_vec());
    assert_eq!(
        w.server.mailbox_len(dev(2, 0)),
        1,
        "not acked before commit"
    );
    let bob = w.nodes.get_mut(&dev(2, 0)).unwrap();
    block_on(bob.commit(&inbound.received)).expect("commit");
    assert_eq!(w.server.mailbox_len(dev(2, 0)), 0);
    w.pump();
    assert_eq!(w.nodes[&dev(1, 0)].pending(), 0, "the sender got the ack");
}

#[test]
fn a_ring_notice_is_handed_back_without_touching_the_mailbox() {
    let mut w = deposited_for_sleeping_bob();
    let ring = Notice {
        instruction: Instruction::Ring {
            call: [7; 16],
            expires_at: Instant(9),
        },
        preview: Some(vec![1]),
    };
    let bob = w.nodes.get_mut(&dev(2, 0)).unwrap();
    let (notice, inbound) =
        block_on(bob.on_notice(&TestCrypto::seal_notice(dev(2, 0), &ring.encode()))).expect("ring");
    assert_eq!(notice, ring);
    assert!(inbound.received.is_empty());
    assert_eq!(w.server.mailbox_len(dev(2, 0)), 1);
}

#[test]
fn a_notice_sealed_to_another_device_is_rejected() {
    let mut w = deposited_for_sleeping_bob();
    let bob = w.nodes.get_mut(&dev(2, 0)).unwrap();
    let wrong = TestCrypto::seal_notice(dev(2, 1), &fetch_notice(1));
    assert!(matches!(
        block_on(bob.on_notice(&wrong)),
        Err(RecvError::Crypto(_))
    ));
    assert_eq!(w.server.mailbox_len(dev(2, 0)), 1);
}
