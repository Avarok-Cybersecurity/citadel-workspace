//! Each plan, end to end: the outcome `send` reports, and that the message
//! arrives once and is acknowledged back.

mod common;

use citadel_multipath::messenger::{Outcome, Route, SendOpts};
use citadel_multipath::{Cid, Instant, LinkHealth};
use common::{dev, World};
use futures::executor::block_on;

const OPTS: SendOpts = SendOpts { ttl: None };
const DOWN: LinkHealth = LinkHealth::Down { since: Instant(0) };

fn alice_and_bob() -> World {
    let mut w = World::new();
    w.add(dev(1, 0));
    w.add(dev(2, 0));
    w
}

fn send(w: &mut World, body: &[u8]) -> Vec<Outcome> {
    let node = w.nodes.get_mut(&dev(1, 0)).unwrap();
    let report = block_on(node.send(Cid(2), body, OPTS)).expect("send");
    report.per_device.into_iter().map(|(_, o)| o).collect()
}

fn assert_delivered_once(w: &World, body: &[u8]) {
    assert_eq!(w.bodies(dev(2, 0)), vec![body.to_vec()]);
    assert_eq!(
        w.delivered.get(&dev(1, 0)).map_or(0, Vec::len),
        1,
        "the sender saw the ack"
    );
    assert_eq!(
        w.nodes[&dev(1, 0)].pending(),
        0,
        "nothing left in the outbox"
    );
}

#[test]
fn an_up_peer_path_carries_it_directly() {
    let mut w = alice_and_bob();
    w.connect(dev(1, 0), dev(2, 0));
    assert_eq!(send(&mut w, b"hi"), vec![Outcome::Sent(Route::Direct)]);
    w.pump();
    assert_delivered_once(&w, b"hi");
}

#[test]
fn with_no_peer_path_an_online_device_is_relayed_to() {
    let mut w = alice_and_bob();
    assert_eq!(send(&mut w, b"hi"), vec![Outcome::Sent(Route::Forward)]);
    w.pump();
    assert_delivered_once(&w, b"hi");
}

#[test]
fn an_offline_device_gets_it_from_its_mailbox_and_it_is_acked_after() {
    let mut w = alice_and_bob();
    w.set_server(dev(2, 0), DOWN);
    let outcome = send(&mut w, b"hi");
    assert!(matches!(outcome[..], [Outcome::Stored(_)]), "{outcome:?}");
    assert_eq!(w.server.mailbox_len(dev(2, 0)), 1);
    w.set_server(dev(2, 0), LinkHealth::Up { rtt_ms: 1 });
    w.fetch(dev(2, 0));
    w.pump();
    assert_delivered_once(&w, b"hi");
    assert_eq!(
        w.server.mailbox_len(dev(2, 0)),
        0,
        "the mailbox was acked once committed"
    );
}

#[test]
fn with_nothing_up_it_is_held_then_sent_when_a_path_comes_up() {
    let mut w = alice_and_bob();
    let alice = w.nodes.get_mut(&dev(1, 0)).unwrap();
    assert!(
        block_on(alice.refresh_directory(Cid(2))),
        "learn Bob's devices while the server is up"
    );
    w.set_server(dev(1, 0), DOWN);
    assert_eq!(send(&mut w, b"hi"), vec![Outcome::Held]);
    w.pump();
    assert!(w.bodies(dev(2, 0)).is_empty());
    w.set_server(dev(1, 0), LinkHealth::Up { rtt_ms: 1 });
    w.tick_all();
    w.pump();
    assert_delivered_once(&w, b"hi");
}

#[test]
fn with_no_directory_and_no_server_the_send_is_refused_not_lost() {
    let mut w = alice_and_bob();
    w.set_server(dev(1, 0), DOWN);
    let node = w.nodes.get_mut(&dev(1, 0)).unwrap();
    let refused = block_on(node.send(Cid(2), b"hi", OPTS));
    assert_eq!(
        refused,
        Err(citadel_multipath::messenger::SendError::NoDirectory(Cid(2)))
    );
    assert_eq!(w.nodes[&dev(1, 0)].pending(), 0);
}

#[test]
fn every_device_of_the_recipient_gets_its_own_copy() {
    let mut w = alice_and_bob();
    w.add(dev(2, 1));
    w.connect(dev(1, 0), dev(2, 0));
    w.set_server(dev(2, 1), DOWN);
    let outcome = send(&mut w, b"both");
    assert_eq!(outcome[0], Outcome::Sent(Route::Direct));
    assert!(matches!(outcome[1], Outcome::Stored(_)), "{outcome:?}");
    w.pump();
    w.set_server(dev(2, 1), LinkHealth::Up { rtt_ms: 1 });
    w.fetch(dev(2, 1));
    w.pump();
    assert_eq!(w.bodies(dev(2, 0)), vec![b"both".to_vec()]);
    assert_eq!(w.bodies(dev(2, 1)), vec![b"both".to_vec()]);
    assert_eq!(w.nodes[&dev(1, 0)].pending(), 0);
}

#[test]
fn a_sender_never_sends_to_itself_when_messaging_its_own_account() {
    let mut w = alice_and_bob();
    w.add(dev(1, 1));
    let node = w.nodes.get_mut(&dev(1, 0)).unwrap();
    let report = block_on(node.send(Cid(1), b"note to self", OPTS)).expect("send");
    let devices: Vec<_> = report.per_device.iter().map(|(d, _)| *d).collect();
    assert_eq!(devices, vec![dev(1, 1)]);
}

#[test]
fn a_mailbox_item_is_not_acked_to_the_server_until_its_message_is_committed() {
    let mut w = alice_and_bob();
    w.auto_commit = false;
    w.set_server(dev(2, 0), DOWN);
    send(&mut w, b"hold on");
    w.set_server(dev(2, 0), LinkHealth::Up { rtt_ms: 1 });
    w.fetch(dev(2, 0));
    assert_eq!(w.bodies(dev(2, 0)).len(), 1, "taken and handed up");
    assert_eq!(
        w.server.mailbox_len(dev(2, 0)),
        1,
        "but still in the mailbox"
    );
    let received = w.inbox[&dev(2, 0)].clone();
    let bob = w.nodes.get_mut(&dev(2, 0)).unwrap();
    block_on(bob.commit(&received)).expect("commit");
    assert_eq!(w.server.mailbox_len(dev(2, 0)), 0, "acked once committed");
}
