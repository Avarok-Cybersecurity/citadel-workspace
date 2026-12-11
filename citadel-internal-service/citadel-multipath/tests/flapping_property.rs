//! Part 2.6's property: under random path flapping, loss and restarts, every
//! message is eventually delivered to every recipient device, or reported
//! expired to the sender; none is delivered twice or out of order.

mod common;

use citadel_multipath::messenger::{Event, SendOpts};
use citadel_multipath::{Cid, DeviceId, Instant, LinkHealth, MessageId, Ttl};
use common::{dev, World, LIMITS};
use futures::executor::block_on;
use proptest::prelude::*;
use std::collections::BTreeSet;

#[derive(Clone, Debug)]
enum Step {
    Send { ttl_ms: Option<u64> },
    Peer(LinkHealth),
    Server(usize, LinkHealth),
    LoseInFlight,
    Advance(u64),
    Pump,
    Fetch(usize),
    Restart(usize),
}

const UP: LinkHealth = LinkHealth::Up { rtt_ms: 1 };
const DOWN: LinkHealth = LinkHealth::Down { since: Instant(0) };

fn devices() -> [DeviceId; 3] {
    [dev(1, 0), dev(2, 0), dev(2, 1)]
}

fn health() -> impl Strategy<Value = LinkHealth> {
    prop_oneof![Just(UP), Just(LinkHealth::Degraded), Just(DOWN)]
}

fn step() -> impl Strategy<Value = Step> {
    prop_oneof![
        3 => proptest::option::of(200u64..5_000).prop_map(|ttl_ms| Step::Send { ttl_ms }),
        2 => health().prop_map(Step::Peer),
        2 => (0usize..3, prop_oneof![Just(UP), Just(DOWN)]).prop_map(|(d, h)| Step::Server(d, h)),
        1 => Just(Step::LoseInFlight),
        2 => (1u64..600).prop_map(Step::Advance),
        2 => Just(Step::Pump),
        1 => (1usize..3).prop_map(Step::Fetch),
        1 => (0usize..3).prop_map(Step::Restart),
    ]
}

fn server_up(w: &World, d: DeviceId) -> bool {
    !matches!(w.server.link_health(d), LinkHealth::Down { .. })
}

fn run(steps: Vec<Step>) {
    let mut w = World::new();
    for d in devices() {
        w.add(d);
    }
    w.connect(dev(1, 0), dev(2, 0));
    let alice = w.nodes.get_mut(&dev(1, 0)).unwrap();
    assert!(block_on(alice.refresh_directory(Cid(2))));
    let mut sent: Vec<(MessageId, u32)> = Vec::new();
    let mut expired: BTreeSet<(DeviceId, MessageId)> = BTreeSet::new();
    let mut note = |events: Vec<Event>| {
        for e in events {
            if let Event::Expired { device, id } = e {
                expired.insert((device, id));
            }
        }
    };
    for s in steps {
        match s {
            Step::Send { ttl_ms } => {
                let n = sent.len() as u32;
                let alice = w.nodes.get_mut(&dev(1, 0)).unwrap();
                let report = block_on(alice.send(
                    Cid(2),
                    &n.to_be_bytes(),
                    SendOpts {
                        ttl: ttl_ms.map(Ttl),
                    },
                ));
                match report {
                    Ok(r) => sent.push((r.id, n)),
                    // A restarted sender with no server has no directory: an
                    // explicit refusal, so nothing was promised.
                    Err(citadel_multipath::messenger::SendError::NoDirectory(_)) => {}
                    Err(e) => panic!("send refused: {e:?}"),
                }
            }
            Step::Peer(h) => match h {
                LinkHealth::Down { .. } => w.link(dev(1, 0), dev(2, 0)).go_down(Instant(0)),
                h => w.link(dev(1, 0), dev(2, 0)).set_health(h),
            },
            Step::Server(d, h) => w.set_server(devices()[d], h),
            Step::LoseInFlight => w.link(dev(1, 0), dev(2, 0)).lose_in_flight(),
            Step::Advance(ms) => {
                w.clock.advance(ms);
                let events = w.tick_all();
                note(events);
            }
            Step::Pump => {
                w.pump();
            }
            Step::Fetch(d) => {
                if server_up(&w, devices()[d]) {
                    w.fetch(devices()[d]);
                }
            }
            Step::Restart(d) => w.restart(devices()[d]),
        }
    }
    // Heal everything and let the system settle.
    w.link(dev(1, 0), dev(2, 0)).set_health(UP);
    for d in devices() {
        w.set_server(d, UP);
    }
    for _ in 0..64 {
        w.clock.advance(LIMITS.retry.max_ms);
        let events = w.tick_all();
        note(events);
        for d in [dev(2, 0), dev(2, 1), dev(1, 0)] {
            w.fetch(d);
        }
        w.pump();
        if w.nodes[&dev(1, 0)].pending() == 0 {
            break;
        }
    }
    assert_eq!(w.nodes[&dev(1, 0)].pending(), 0, "the outbox never drained");
    for d in [dev(2, 0), dev(2, 1)] {
        let got: Vec<u32> = w
            .bodies(d)
            .iter()
            .map(|b| u32::from_be_bytes(b[..4].try_into().unwrap()))
            .collect();
        assert!(
            got.windows(2).all(|p| p[0] < p[1]),
            "{d:?} got duplicates or disorder: {got:?}"
        );
        let got: BTreeSet<u32> = got.into_iter().collect();
        for (id, n) in &sent {
            assert!(
                got.contains(n) || expired.contains(&(d, *id)),
                "{d:?} never got #{n} and no expiry was reported"
            );
        }
    }
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 2048, ..ProptestConfig::default() })]
    #[test]
    fn every_message_is_delivered_once_in_order_or_reported_expired(steps in proptest::collection::vec(step(), 1..80)) {
        run(steps);
    }
}
