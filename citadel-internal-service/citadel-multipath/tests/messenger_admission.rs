//! A sender seals only to listed devices its crypto admits (`DeviceCrypto::admit`): the others
//! are skipped and named in the report; a member with none admitted refuses the send before any
//! seq is minted; and each send judges the listing as the server gives it now.
//!
//! Controls: make `MemCrypto::admit` admit every entry → the substituted key is sealed to and
//! nothing is skipped; make `fresh_listing` keep a cached listing → the device added after the
//! first send is never reached.

mod common;

use citadel_multipath::messenger::{SendError, SendOpts};
use citadel_multipath::path::DeviceKey;
use citadel_multipath::state::Unverified;
use citadel_multipath::{Cid, Instant, LinkHealth, Seq};
use common::{dev, World};
use futures::executor::block_on;

const OPTS: SendOpts = SendOpts { ttl: None };
const DOWN: LinkHealth = LinkHealth::Down { since: Instant(0) };

/// alice (1), bob on two devices (2), both of bob's asleep.
fn world() -> World {
    let mut w = World::new();
    for device in [dev(1, 0), dev(2, 0), dev(2, 1)] {
        w.add(device);
    }
    for device in [dev(2, 0), dev(2, 1)] {
        w.set_server(device, DOWN);
    }
    w
}

/// The server lists `device` under a key that is not its own.
fn substitute(w: &World, device: citadel_multipath::DeviceId) {
    let _path = w.server.register(device, DeviceKey(vec![9; 8]));
    w.set_server(device, DOWN);
}

fn wake(w: &mut World, device: citadel_multipath::DeviceId) {
    w.set_server(device, LinkHealth::Up { rtt_ms: 1 });
    w.fetch(device);
    w.pump();
}

#[test]
fn a_device_that_does_not_verify_is_skipped_and_named() {
    let mut w = world();
    substitute(&w, dev(2, 1));
    let node = w.nodes.get_mut(&dev(1, 0)).unwrap();
    let report = block_on(node.send(Cid(2), b"hi", OPTS)).unwrap();
    let sent: Vec<_> = report.per_device.iter().map(|(d, _)| *d).collect();
    assert_eq!(sent, [dev(2, 0)]);
    assert_eq!(report.skipped, [(dev(2, 1), Unverified::MailboxKey)]);
    assert_eq!(node.pending(), 1, "nothing queued for the skipped device");

    wake(&mut w, dev(2, 0));
    assert_eq!(w.bodies(dev(2, 0)), [b"hi".to_vec()]);
}

#[test]
fn a_member_with_no_device_that_verifies_refuses_the_send_and_spends_no_seq() {
    let mut w = world();
    substitute(&w, dev(2, 0));
    substitute(&w, dev(2, 1));
    let node = w.nodes.get_mut(&dev(1, 0)).unwrap();
    let refused = block_on(node.send(Cid(2), b"hi", OPTS));
    assert_eq!(
        refused.map(|_| ()),
        Err(SendError::NoVerifiedDevices {
            cid: Cid(2),
            skipped: vec![
                (dev(2, 0), Unverified::MailboxKey),
                (dev(2, 1), Unverified::MailboxKey)
            ],
        })
    );
    assert_eq!(node.pending(), 0);

    let _path = w
        .server
        .register(dev(2, 0), citadel_multipath::memory::key_of(dev(2, 0)));
    w.set_server(dev(2, 0), DOWN);
    let node = w.nodes.get_mut(&dev(1, 0)).unwrap();
    block_on(node.send(Cid(2), b"again", OPTS)).unwrap();
    wake(&mut w, dev(2, 0));
    let got = &w.inbox[&dev(2, 0)];
    assert_eq!((got.len(), got[0].seq), (1, Seq(1)), "no seq was spent");
}

#[test]
fn each_send_judges_the_listing_as_the_server_gives_it_now() {
    let mut w = World::new();
    for device in [dev(1, 0), dev(2, 0)] {
        w.add(device);
    }
    w.set_server(dev(2, 0), DOWN);
    let node = w.nodes.get_mut(&dev(1, 0)).unwrap();
    block_on(node.send(Cid(2), b"one", OPTS)).unwrap();

    w.add(dev(2, 1));
    w.set_server(dev(2, 1), DOWN);
    let node = w.nodes.get_mut(&dev(1, 0)).unwrap();
    let report = block_on(node.send(Cid(2), b"two", OPTS)).unwrap();
    let sent: Vec<_> = report.per_device.iter().map(|(d, _)| *d).collect();
    assert_eq!(
        sent,
        [dev(2, 0), dev(2, 1)],
        "the device added since is reached"
    );
}
