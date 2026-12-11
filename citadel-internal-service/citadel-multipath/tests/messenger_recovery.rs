//! Loss, duplication, restarts and expiry: nothing trusted to a link (gap 7),
//! nothing acknowledged that was not kept, nothing delivered twice.

mod common;

use citadel_multipath::messenger::{Event, SendOpts};
use citadel_multipath::wire::SealedEnvelope;
use citadel_multipath::{Cid, Instant, LinkHealth, PathId, Seq, Ttl};
use common::{dev, World, LIMITS};
use futures::executor::block_on;

const OPTS: SendOpts = SendOpts { ttl: None };

fn send(w: &mut World, body: &[u8], opts: SendOpts) {
    let node = w.nodes.get_mut(&dev(1, 0)).unwrap();
    block_on(node.send(Cid(2), body, opts)).expect("send");
}

fn world() -> World {
    let mut w = World::new();
    w.add(dev(1, 0));
    w.add(dev(2, 0));
    w
}

fn after_retry(w: &mut World) {
    w.clock.advance(LIMITS.retry.max_ms);
    w.tick_all();
    w.pump();
}

#[test]
fn a_link_that_dies_mid_flight_loses_nothing() {
    let mut w = world();
    w.connect(dev(1, 0), dev(2, 0));
    send(&mut w, b"in flight", OPTS);
    assert_eq!(w.link(dev(1, 0), dev(2, 0)).in_flight(), 1);
    w.link(dev(1, 0), dev(2, 0)).go_down(Instant(0));
    w.pump();
    assert!(
        w.bodies(dev(2, 0)).is_empty(),
        "the frame died with the link"
    );
    after_retry(&mut w);
    assert_eq!(
        w.bodies(dev(2, 0)),
        vec![b"in flight".to_vec()],
        "the outbox sent it again, by relay"
    );
    assert_eq!(w.nodes[&dev(1, 0)].pending(), 0);
}

#[test]
fn a_lost_ack_means_a_resend_that_is_delivered_once_and_acked_again() {
    let mut w = world();
    let control = w.connect(dev(1, 0), dev(2, 0));
    send(&mut w, b"once", OPTS);
    // Bob takes the frame; his ack is then lost on the way back.
    let node = w.nodes.get_mut(&dev(2, 0)).unwrap();
    let frame = node.peer_mut(dev(1, 0)).unwrap().try_recv().expect("frame");
    let inbound = block_on(node.on_frame(PathId::Peer(dev(1, 0)), frame)).expect("on_frame");
    block_on(node.commit(&inbound.received)).expect("commit");
    control.lose_in_flight();
    assert_eq!(w.nodes[&dev(1, 0)].pending(), 1, "no ack arrived");
    after_retry(&mut w);
    assert_eq!(
        w.bodies(dev(2, 0)),
        Vec::<Vec<u8>>::new(),
        "the resend is a duplicate, not a new message"
    );
    assert_eq!(
        w.nodes[&dev(1, 0)].pending(),
        0,
        "the duplicate was acked again"
    );
}

#[test]
fn nothing_is_acked_until_committed_and_a_restart_before_that_redelivers() {
    let mut w = world();
    w.auto_commit = false;
    w.connect(dev(1, 0), dev(2, 0));
    send(&mut w, b"keep me", OPTS);
    w.pump();
    assert_eq!(w.bodies(dev(2, 0)).len(), 1, "handed up");
    assert_eq!(w.nodes[&dev(1, 0)].pending(), 1, "but not acknowledged");
    w.restart(dev(2, 0));
    w.inbox.clear();
    w.auto_commit = true;
    after_retry(&mut w);
    assert_eq!(
        w.bodies(dev(2, 0)),
        vec![b"keep me".to_vec()],
        "handed up again after the restart"
    );
    assert_eq!(w.nodes[&dev(1, 0)].pending(), 0);
}

#[test]
fn a_committed_message_is_not_handed_up_again_after_a_restart() {
    let mut w = world();
    w.connect(dev(1, 0), dev(2, 0));
    send(&mut w, b"once", OPTS);
    let bob = w.nodes.get_mut(&dev(2, 0)).unwrap();
    let frame = bob.peer_mut(dev(1, 0)).unwrap().try_recv().expect("frame");
    let first = block_on(bob.on_frame(PathId::Peer(dev(1, 0)), frame.clone())).expect("on_frame");
    block_on(bob.commit(&first.received)).expect("commit");
    assert_eq!(first.received.len(), 1);
    w.restart(dev(2, 0));
    // The same envelope again, as a slow relay or a re-taken mailbox item would bring it.
    let bob = w.nodes.get_mut(&dev(2, 0)).unwrap();
    let replay = block_on(bob.on_frame(PathId::Server, frame)).expect("on_frame");
    assert!(replay.received.is_empty(), "handed up twice: {replay:?}");
    assert_eq!(
        w.link(dev(1, 0), dev(2, 0)).in_flight(),
        1,
        "a replay of a committed message is acked again, not held"
    );
}

#[test]
fn the_sender_outbox_survives_a_restart() {
    let mut w = world();
    let alice = w.nodes.get_mut(&dev(1, 0)).unwrap();
    assert!(block_on(alice.refresh_directory(Cid(2))));
    w.set_server(dev(2, 0), LinkHealth::Down { since: Instant(0) });
    w.set_server(dev(1, 0), LinkHealth::Down { since: Instant(0) });
    send(&mut w, b"durable", OPTS);
    assert_eq!(w.stores[&dev(1, 0)].rows(), 1);
    w.restart(dev(1, 0));
    assert_eq!(w.nodes[&dev(1, 0)].pending(), 1, "resumed from the store");
    w.set_server(dev(1, 0), LinkHealth::Up { rtt_ms: 1 });
    w.set_server(dev(2, 0), LinkHealth::Up { rtt_ms: 1 });
    let alice = w.nodes.get_mut(&dev(1, 0)).unwrap();
    assert!(block_on(alice.refresh_directory(Cid(2))));
    after_retry(&mut w);
    assert_eq!(w.bodies(dev(2, 0)), vec![b"durable".to_vec()]);
    assert_eq!(w.stores[&dev(1, 0)].rows(), 0, "the ack removed the row");
}

#[test]
fn past_its_ttl_a_message_is_reported_expired_and_a_tombstone_keeps_the_stream_moving() {
    let mut w = world();
    let alice = w.nodes.get_mut(&dev(1, 0)).unwrap();
    assert!(block_on(alice.refresh_directory(Cid(2))));
    w.set_server(dev(1, 0), LinkHealth::Down { since: Instant(0) });
    send(
        &mut w,
        b"too late",
        SendOpts {
            ttl: Some(Ttl(1_000)),
        },
    );
    send(&mut w, b"no ttl", OPTS);
    w.clock.advance(999);
    assert!(!w
        .tick_all()
        .iter()
        .any(|e| matches!(e, Event::Expired { .. })));
    w.clock.advance(1);
    let events = w.tick_all();
    assert!(
        events
            .iter()
            .any(|e| matches!(e, Event::Expired { device, .. } if *device == dev(2, 0))),
        "{events:?}"
    );
    w.set_server(dev(1, 0), LinkHealth::Up { rtt_ms: 1 });
    after_retry(&mut w);
    assert_eq!(
        w.bodies(dev(2, 0)),
        vec![b"no ttl".to_vec()],
        "seq 2 was not held behind the expired seq 1"
    );
    assert_eq!(
        w.nodes[&dev(1, 0)].pending(),
        0,
        "the tombstone was acknowledged too"
    );
    assert_eq!(w.stores[&dev(1, 0)].rows(), 0);
}

#[test]
fn an_envelope_whose_header_was_rewritten_in_transit_is_rejected() {
    let mut w = world();
    let control = w.connect(dev(1, 0), dev(2, 0));
    send(&mut w, b"hi", OPTS);
    let bob = w.nodes.get_mut(&dev(2, 0)).unwrap();
    let frame = bob.peer_mut(dev(1, 0)).unwrap().try_recv().expect("frame");
    let mut env = SealedEnvelope::from_frame(&frame).expect("decode");
    env.header.seq = Seq(7);
    let refused = block_on(bob.on_frame(PathId::Peer(dev(1, 0)), env.to_frame()));
    assert!(
        matches!(
            refused,
            Err(citadel_multipath::messenger::RecvError::Crypto(_))
        ),
        "{refused:?}"
    );
    drop(control);
}

#[test]
fn a_deposit_that_expires_unread_comes_back_to_its_sender_once_as_a_receipt() {
    let mut w = world();
    let alice = w.nodes.get_mut(&dev(1, 0)).unwrap();
    assert!(block_on(alice.refresh_directory(Cid(2))));
    w.set_server(dev(2, 0), LinkHealth::Down { since: Instant(0) });
    send(
        &mut w,
        b"unread",
        SendOpts {
            ttl: Some(Ttl(1_000)),
        },
    );
    w.clock.advance(1_000);
    let alice = w.nodes.get_mut(&dev(1, 0)).unwrap();
    let inbound = block_on(alice.fetch_mailbox()).expect("take");
    assert_eq!(inbound.expired.len(), 1, "{inbound:?}");
    assert_eq!(inbound.expired[0].0, dev(2, 0));
    let again = block_on(alice.fetch_mailbox()).expect("take again");
    assert!(again.expired.is_empty(), "taken, then acked: told once");
}
