//! Following the network on the fake machine: what is added, what is taken back, and that the
//! rules are never touched for it. The real tables are the root CI job's.

use citadel_vpn::{IpNet, OnAgentGone};

use crate::core::route::{Route, Row};
use crate::engine::Engine;
use crate::fake::{FakeJournal, FakeOs, World};
use crate::test_plan::{apply, plan_with};

const NOW: u64 = 900;

fn net(s: &str) -> IpNet {
    let (a, p) = s.split_once('/').unwrap();
    IpNet::new(a.parse().unwrap(), p.parse().unwrap()).unwrap()
}

fn join(world: &World, nets: &[&str]) {
    *world.outside.borrow_mut() = nets
        .iter()
        .map(|n| Row {
            net: net(n),
            dev: "en0".into(),
        })
        .collect();
}

fn engine(world: &World) -> Engine<FakeOs, FakeJournal> {
    Engine::new(FakeOs::new(world), FakeJournal(world.clone()))
}

fn in_tunnel(world: &World, n: &str) -> bool {
    world.machine.borrow().routes.contains(&Route::Tunnel {
        net: net(n),
        dev: "citvpn0".into(),
    })
}

fn on_link(world: &World) -> usize {
    let m = world.machine.borrow();
    m.routes
        .iter()
        .filter(|r| matches!(r, Route::OnLink { .. }))
        .count()
}

#[test]
fn a_public_local_network_goes_through_the_tunnel_from_the_start_and_after_a_change() {
    let world = World::new();
    join(&world, &["192.168.1.0/24", "8.8.8.0/24"]);
    let mut e = engine(&world);
    let _up = e
        .apply(apply(plan_with(OnAgentGone::Hold, false)), NOW)
        .unwrap();
    assert!(in_tunnel(&world, "8.8.8.0/25") && in_tunnel(&world, "8.8.8.128/25"));
    assert!(
        !in_tunnel(&world, "192.168.1.0/25"),
        "the LAN is left alone"
    );

    // Another network, this one over the exit's own.
    join(&world, &["10.0.0.0/8"]);
    world.events.borrow_mut().clear();
    assert!(e.follow_network().unwrap());
    assert!(in_tunnel(&world, "10.77.0.0/16"));
    assert!(!in_tunnel(&world, "8.8.8.0/25"), "no longer needed");
    let events = world.events.borrow().clone();
    assert!(
        !events.iter().any(|e| e.contains("rules")),
        "the firewall never waits for the network: {events:?}"
    );
    e.follow_network().unwrap();
    world.events.borrow_mut().clear();
    assert!(!e.follow_network().unwrap(), "nothing changed");
    assert_eq!(*world.events.borrow(), Vec::<String>::new());
}

/// The kernel drops a link's routes when it is cut: the next look puts ours back.
#[test]
fn multicast_routes_come_back_with_the_link() {
    let world = World::new();
    let mut e = engine(&world);
    let _up = e
        .apply(apply(plan_with(OnAgentGone::Hold, false)), NOW)
        .unwrap();
    assert_eq!(on_link(&world), 3);
    world
        .machine
        .borrow_mut()
        .routes
        .retain(|r| !matches!(r, Route::OnLink { .. }));
    assert!(e.follow_network().unwrap());
    assert_eq!(on_link(&world), 3);
}

#[test]
fn a_route_that_cannot_be_added_stops_nothing() {
    let world = World::new();
    let mut e = engine(&world);
    let _up = e
        .apply(apply(plan_with(OnAgentGone::Hold, false)), NOW)
        .unwrap();
    join(&world, &["8.8.8.0/24"]);
    *world.fail_on.borrow_mut() = Some("add_route");
    assert!(e.follow_network().unwrap());
    *world.fail_on.borrow_mut() = None;
    assert!(!in_tunnel(&world, "8.8.8.0/25"));
    e.stop().unwrap();
}

#[test]
fn the_option_switches_on_the_tunnel_that_is_up() {
    let world = World::new();
    let mut e = engine(&world);
    let on = plan_with(OnAgentGone::Hold, false);
    let first = e.apply(apply(on.clone()), NOW).unwrap();
    let allowed = |w: &World| {
        let rules = w.machine.borrow().rules.clone().unwrap();
        rules.contains("192.168.0.0/16")
    };
    assert!(allowed(&world));
    for want in [false, true] {
        world.events.borrow_mut().clear();
        let up = e.apply(apply(on.with_local_network(want)), NOW).unwrap();
        assert_eq!(up.device, first.device);
        assert_eq!(
            (allowed(&world), on_link(&world)),
            (want, 3 * usize::from(want))
        );
        let events = world.events.borrow().clone();
        assert!(events[0].starts_with("save") && events[1] == "install_rules");
        for never in ["open_device", "close_device", "remove_rules"] {
            assert!(!events.iter().any(|e| e == never), "{events:?}");
        }
    }
    // Off and dropped: the hold keeps the answer.
    e.apply(apply(on.with_local_network(false)), NOW).unwrap();
    e.agent_gone(1000).unwrap();
    assert!(!allowed(&world) && e.holding());
}
