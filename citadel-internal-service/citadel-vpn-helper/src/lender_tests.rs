use citadel_vpn::{IpNet, Sysctl};
use citadel_vpn_helper_client::share::{CannotShare, ShareFault};

use crate::core::route::Row;
use crate::core::share::tests::{net, on};
use crate::core::share::ClientHas;
use crate::fake_share::FakeShare;
use crate::lender::Lender;

fn lender(on: &FakeShare) -> Lender<FakeShare, FakeShare> {
    Lender::start(on.clone(), on.clone())
}

fn row(net_: &str, dev: &str) -> Row {
    Row {
        net: net(net_),
        dev: dev.into(),
    }
}

fn nobody() -> ClientHas {
    ClientHas::default()
}

/// At every change, of the machine or of the file, on the way up and on the way down.
#[test]
fn killed_anywhere_the_next_helper_leaves_the_machine_as_it_was() {
    let mut points = 0;
    for kill in 0.. {
        let ground = FakeShare::new();
        let before = ground.snapshot();
        ground.with(|g| g.left = Some(kill));
        let mut l = lender(&ground);
        let done = l.on(on(), &nobody()).is_ok() && l.off();
        drop(l);
        ground.with(|g| g.left = None);
        lender(&ground);
        assert_eq!(ground.snapshot(), before, "killed at change {kill}");
        ground.with(|g| {
            assert!(g.file.is_none(), "killed at change {kill}");
            assert!(!g.bare, "the device was there without the table: {kill}");
        });
        points += 1;
        if done {
            break;
        }
    }
    assert!(points > 15, "only {points}");
}

#[test]
fn a_step_that_fails_takes_all_of_it_back() {
    for step in ["table", "device", "routes", "rule", "switch"] {
        let ground = FakeShare::new();
        ground.with(|g| g.fails = Some(step));
        let mut l = lender(&ground);
        assert_eq!(l.on(on(), &nobody()).err(), Some(CannotShare::Failed));
        assert_eq!(ground.snapshot(), Default::default(), "{step}");
        ground.with(|g| g.fails = None);
        assert!(l.on(on(), &nobody()).is_ok(), "{step}: and it can be lent");
    }
}

#[test]
fn a_device_that_cannot_be_removed_keeps_its_table_until_it_is() {
    let ground = FakeShare::new();
    let mut l = lender(&ground);
    l.on(on(), &nobody()).ok().unwrap();
    ground.with(|g| g.fails = Some("no device"));
    assert!(!l.off());
    assert!(ground.with(|g| g.table.is_some() && !g.bare));
    assert_eq!(l.can(&nobody()), Err(CannotShare::Unrestored));
    ground.with(|g| g.fails = None);
    assert_eq!(l.tick(&nobody()), None);
    assert_eq!(ground.snapshot(), Default::default());
}

#[test]
fn a_file_that_cannot_be_read_still_takes_the_device_down() {
    let ground = FakeShare::new();
    let mut l = lender(&ground);
    l.on(on(), &nobody()).ok().unwrap();
    drop(l);
    ground.with(|g| g.file = Some(b"?".to_vec()));
    lender(&ground);
    let (there, _, table) = ground.snapshot();
    assert!(there.is_empty() && table.is_none(), "{there:?}");
}

#[test]
fn why_a_computer_cannot_lend_its_line_is_said() {
    let ground = FakeShare::new();
    let mut l = lender(&ground);
    assert_eq!(l.can(&nobody()), Ok(()));
    let another = ClientHas {
        another_persons: true,
        ..nobody()
    };
    assert_eq!(l.can(&another), Err(CannotShare::AnotherPersons));
    ground.with(|g| g.forbids = true);
    assert_eq!(l.can(&nobody()), Err(CannotShare::FirewallForbids));
    ground.with(|g| (g.forbids, g.table) = (false, Some("root's own exit".into())));
    assert_eq!(l.can(&nobody()), Err(CannotShare::AlreadyShared));
    ground.with(|g| (g.table, g.uplink) = (None, None));
    assert_eq!(l.can(&nobody()), Err(CannotShare::NoUplink));
    let client = ClientHas {
        device: Some("citvpn0".into()),
        ..nobody()
    };
    ground.with(|g| g.uplink = Some("citvpn0".into()));
    assert_eq!(l.can(&client), Err(CannotShare::NoUplink), "its own tunnel");
    ground.with(|g| (g.uplink, g.rows) = (Some("eth0".into()), vec![row("9.9.9.0/24", "eth0")]));
    let near = CannotShare::Refused(ShareFault::Resolvers);
    assert_eq!(l.on(on(), &nobody()).err(), Some(near));
    assert_eq!(ground.snapshot(), Default::default());
}

#[test]
fn a_network_joined_later_is_blocked_and_one_with_the_clients_addresses_ends_it() {
    let ground = FakeShare::new();
    let mut l = lender(&ground);
    l.on(on(), &nobody()).ok().unwrap();
    ground.with(|g| g.rows = vec![row("198.51.100.0/24", "eth1")]);
    assert_eq!(l.tick(&nobody()), None);
    let table = ground.with(|g| g.table.clone()).unwrap();
    assert!(
        table.contains("198.51.100.0/24") && table.contains("203.0.113.7/32"),
        "{table}"
    );
    ground.with(|g| g.rows.push(row("10.91.0.0/16", "eth1")));
    assert_eq!(l.tick(&nobody()), Some(CannotShare::Overlap));
    assert_eq!(ground.snapshot(), Default::default());
}

/// A container engine that starts has the whole machine forward, and may forbid it all the same.
#[test]
fn a_machine_that_forwards_for_others_keeps_its_exit_until_its_firewall_forbids_it() {
    let ground = FakeShare::new();
    let mut l = lender(&ground);
    l.on(on(), &nobody()).ok().unwrap();
    let host = format!("{:?}", Sysctl::AllForwardingV4);
    ground.with(|g| g.switches.insert(host.clone(), 1));
    assert_eq!(l.tick(&nobody()), None);
    ground.with(|g| g.forbids = true);
    assert_eq!(l.tick(&nobody()), Some(CannotShare::FirewallForbids));
    let (there, switches, table) = ground.snapshot();
    assert!(there.is_empty() && table.is_none(), "{there:?}");
    assert!(switches.contains_key(&host), "it is theirs");
}

#[test]
fn a_tunnel_with_the_clients_addresses_goes_first() {
    let ground = FakeShare::new();
    let mut l = lender(&ground);
    l.on(on(), &nobody()).ok().unwrap();
    assert_eq!(l.make_way(&[net("10.77.0.0/16")]), None);
    let resolver = [IpNet::host("10.91.7.1".parse().unwrap())];
    assert_eq!(l.make_way(&resolver), Some(CannotShare::Overlap));
    assert_eq!(ground.snapshot(), Default::default());
}

#[test]
fn another_uplink_is_followed_and_without_one_nothing_passes() {
    let ground = FakeShare::new();
    let mut l = lender(&ground);
    l.on(on(), &nobody()).ok().unwrap();
    let forwards = |ground: &FakeShare, dev: &str| {
        let name = Sysctl::Forwarding {
            family: citadel_vpn::Family::V4,
            device: dev.into(),
        };
        ground.with(|g| g.switches.get(&format!("{name:?}")) == Some(&1))
    };
    assert!(forwards(&ground, "wlan0"));
    ground.with(|g| g.uplink = None);
    assert_eq!(l.tick(&nobody()), None);
    let table = ground.with(|g| g.table.clone()).unwrap();
    assert!(!table.contains("accept\n"), "{table}");
    assert!(!forwards(&ground, "wlan0"));
    ground.with(|g| g.uplink = Some("eth0".into()));
    assert_eq!(l.tick(&nobody()), None);
    let there = ground.with(|g| (g.there.contains("routes by eth0"), g.bare));
    assert_eq!(there, (true, false));
    assert!(forwards(&ground, "eth0"));
    ground.with(|g| g.uplink = Some("wlan0".into()));
    assert_eq!(l.tick(&nobody()), None, "from one straight to the other");
    assert!(forwards(&ground, "wlan0") && !forwards(&ground, "eth0"));
    ground.with(|g| g.table = None);
    assert_eq!(l.tick(&nobody()), Some(CannotShare::Failed), "no table");
    assert_eq!(ground.snapshot(), Default::default());
}
