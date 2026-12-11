//! The group mailbox (v1): the sender seals one copy per device of every member, under one id,
//! each in its own device's stream; past the recipients cap the whole send is refused at the
//! door, with no seq minted.

mod common;

use citadel_multipath::messenger::{SendError, SendOpts};
use citadel_multipath::{Cid, Instant, LinkHealth, Seq};
use common::{dev, World};
use futures::executor::block_on;

const OPTS: SendOpts = SendOpts { ttl: None };
const DOWN: LinkHealth = LinkHealth::Down { since: Instant(0) };

/// alice (1), bob on two devices (2), carol (3): all but alice asleep.
fn group(max_recipients: usize) -> World {
    let mut w = World::new();
    w.limits.max_recipients = max_recipients;
    for device in [dev(1, 0), dev(2, 0), dev(2, 1), dev(3, 0)] {
        w.add(device);
    }
    for device in [dev(2, 0), dev(2, 1), dev(3, 0)] {
        w.set_server(device, DOWN);
    }
    w
}

fn wake_and_fetch(w: &mut World, devices: &[citadel_multipath::DeviceId]) {
    for device in devices {
        w.set_server(*device, LinkHealth::Up { rtt_ms: 1 });
        w.fetch(*device);
    }
    w.pump();
}

#[test]
fn every_device_of_every_member_gets_one_copy_under_one_id() {
    let mut w = group(8);
    let node = w.nodes.get_mut(&dev(1, 0)).unwrap();
    let report = block_on(node.send_group(&[Cid(2), Cid(3), Cid(2)], b"team", OPTS)).unwrap();
    let devices: Vec<_> = report.per_device.iter().map(|(d, _)| *d).collect();
    assert_eq!(
        devices,
        [dev(2, 0), dev(2, 1), dev(3, 0)],
        "a repeated member once"
    );

    wake_and_fetch(&mut w, &[dev(2, 0), dev(2, 1), dev(3, 0)]);
    for device in [dev(2, 0), dev(2, 1), dev(3, 0)] {
        let got = &w.inbox[&device];
        assert_eq!(got.len(), 1, "{device:?}");
        assert_eq!(
            (got[0].id, got[0].seq),
            (report.id, Seq(1)),
            "own stream, one id"
        );
        assert_eq!(got[0].body, b"team");
    }
    assert_eq!(w.nodes[&dev(1, 0)].pending(), 0, "every copy acked");
}

#[test]
fn past_the_recipients_cap_the_whole_send_is_refused_and_no_seq_is_spent() {
    let mut w = group(2);
    let node = w.nodes.get_mut(&dev(1, 0)).unwrap();
    let refused = block_on(node.send_group(&[Cid(2), Cid(3)], b"too many", OPTS));
    assert_eq!(
        refused.map(|_| ()),
        Err(SendError::TooManyRecipients { devices: 3, cap: 2 })
    );
    assert_eq!(node.pending(), 0);
    block_on(node.send(Cid(3), b"just carol", OPTS)).unwrap();

    wake_and_fetch(&mut w, &[dev(3, 0)]);
    let got = &w.inbox[&dev(3, 0)];
    assert_eq!(
        (got.len(), got[0].seq),
        (1, Seq(1)),
        "no gap in carol's stream"
    );
}

#[test]
fn an_unknown_member_or_no_member_refuses_the_whole_send() {
    let mut w = group(8);
    let node = w.nodes.get_mut(&dev(1, 0)).unwrap();
    let unknown = block_on(node.send_group(&[Cid(2), Cid(9)], b"x", OPTS));
    assert!(
        matches!(unknown, Err(SendError::NoDevices(Cid(9)))),
        "{unknown:?}"
    );
    let none = block_on(node.send_group(&[], b"x", OPTS));
    assert!(matches!(none, Err(SendError::NoRecipients)), "{none:?}");
    assert_eq!(node.pending(), 0, "nothing queued for bob either");
}
