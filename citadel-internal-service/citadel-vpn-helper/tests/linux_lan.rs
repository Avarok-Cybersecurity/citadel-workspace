//! The local network on a real Linux machine, as root, in network namespaces (06 §6.3, §6.5,
//! §6.7): what leaves by the physical link and what comes out of the tunnel, packet by packet.
//! Run by the `vpn_helper_root` CI job.
#![cfg(target_os = "linux")]

mod common;

use citadel_vpn::OnAgentGone;

use common::child::{spawn, ChildProc};
use common::lan::*;
use common::*;

/// The helper's side, run by `up`. Without CVH_ROLE it does nothing.
#[test]
#[ignore]
fn child() {
    if std::env::var("CVH_ROLE").is_ok() {
        common::lan_child::drive();
    }
}

fn ask(c: &mut ChildProc, what: &str) -> String {
    c.say(what);
    c.line()
}

fn up() -> ChildProc {
    let mut c = spawn("lan", OnAgentGone::Hold);
    assert_eq!(c.line(), "UP");
    c
}

/// Sends to `to`: whether it left by the physical link, and whether the tunnel carried it.
fn goes(c: &mut ChildProc, to: &str) -> (bool, bool) {
    let left = arrives(to, 9999);
    (left, ask(c, &format!("carried {to}")) == "true")
}

fn local_addresses() -> Vec<(String, u16)> {
    let far = far_link_local();
    [
        (DEVICE4, 445),
        ("192.168.50.255", 9),
        ("255.255.255.255", 9),
        ("224.0.0.251", 5353),
        ("ff02::fb%vc", 5353),
        (DEVICE6, 445),
        (far.as_str(), 445),
    ]
    .map(|(a, p)| (a.to_owned(), p))
    .to_vec()
}

/// Whether anything sent past the gateway leaves outside the tunnel. The canary's own addresses are
/// this link's, so with the local network allowed only its carrier says something.
fn strangers_reached() -> [bool; 2] {
    [PUBLIC, "2001:4860:4860::8888"].map(|to| arrives(to, 9999))
}

/// Unicast, broadcast, multicast and mDNS, both families, with an exit that has no IPv6: up,
/// switched off and on again without a new tunnel, and blocked.
#[test]
#[ignore]
fn the_local_network_is_reached_with_the_option_on_and_not_with_it_off() {
    setup();
    private_lan();
    let before = snapshot();
    let all = local_addresses();
    let reached = |on: bool, when: &str| {
        for (to, port) in &all {
            assert_eq!(arrives(to, *port), on, "{to}:{port} {when}");
        }
        for to in [DEVICE4, DEVICE6] {
            for port in [53, 853] {
                assert!(!arrives(to, port), "DNS to {to}:{port} {when}");
            }
        }
    };
    for (to, port) in &all {
        assert!(arrives(to, *port), "{to}:{port} before the VPN");
    }
    assert!(arrives(DEVICE4, 53), "the watch sees DNS before the VPN");
    assert_eq!(strangers_reached(), [true; 2], "the watch sees them");
    let mut c = up();
    reached(true, "up");
    assert_eq!(goes(&mut c, DEVICE4), (true, false), "never in the tunnel");
    assert_eq!(ask(&mut c, "local off"), "SWITCHED");
    reached(false, "switched off");
    assert_eq!(ask(&mut c, "local on"), "SWITCHED");
    reached(true, "switched on");
    assert_eq!(ask(&mut c, "gone"), "HELD");
    reached(true, "blocked");
    let only = "and only the local network, while blocked";
    assert_eq!(strangers_reached(), [false; 2], "{only}");
    assert_eq!(canary().1, 1, "the agent's own to its carrier");
    assert_eq!(ask(&mut c, "stop"), "CLEAN");
    c.wait();
    assert_eq!(snapshot(), before);
    teardown();
}

/// A Wi-Fi that says public addresses are local, and hands out routes for them (DHCP option
/// 121). Alone the firewall blocks them; with the routes the tunnel carries them; without both
/// they leak, which is what the watch must be able to see.
#[test]
#[ignore]
fn a_hostile_networks_public_addresses_never_leave_outside() {
    setup();
    let handed_out = || {
        join("8.8.8.2/24", &format!("{PUBLIC}/24"));
        far("ip addr add 9.9.9.9/32 dev vn");
        client("ip route add 9.9.0.0/16 via 10.200.0.1 dev vc metric 100");
        client("ip route add 9.9.9.9/32 via 10.200.0.1 dev vc metric 100");
    };
    handed_out();
    let mut c = up();
    for to in [PUBLIC, "9.9.9.9", "9.9.1.1"] {
        assert_eq!(goes(&mut c, to), (false, true), "{to}");
    }
    for net in ["8.8.8.0/25", "8.8.8.128/25", "9.9.0.0/17", "9.9.9.9/32"] {
        client(&format!("ip route del {net} dev citvpn0"));
    }
    for to in [PUBLIC, "9.9.9.9"] {
        assert_eq!(
            goes(&mut c, to),
            (false, false),
            "{to}: blocked, not lost sight of"
        );
    }
    client("nft delete table inet citadel_vpn_client");
    for to in [PUBLIC, "9.9.9.9"] {
        assert_eq!(
            goes(&mut c, to),
            (true, false),
            "{to}: the watch sees a leak"
        );
    }
    assert_eq!(ask(&mut c, "stop"), "CLEAN");
    c.wait();
    teardown();
}

/// The machine moves to other networks while the tunnel is up: nothing leaves between the change
/// and the helper's next look, and the kernel tells the helper to look.
#[test]
#[ignore]
fn a_new_network_is_followed_with_no_gap() {
    setup();
    let mut c = up();
    assert_eq!(ask(&mut c, "follow"), "FOLLOWED");
    assert_eq!(ask(&mut c, "settle"), "SETTLED");
    assert_eq!(ask(&mut c, "told"), "false");
    join("8.8.8.2/24", &format!("{PUBLIC}/24"));
    assert_eq!(goes(&mut c, PUBLIC), (false, false), "before the look");
    assert_eq!(ask(&mut c, "told"), "true");
    assert_eq!(ask(&mut c, "follow"), "FOLLOWED");
    assert_eq!(goes(&mut c, PUBLIC), (false, true), "after it");

    private_lan();
    assert!(arrives(DEVICE4, 445), "a private one needs no look");

    // One that uses the exit's own addresses: they stay the exit's.
    join("10.77.3.2/16", "10.77.3.1/16");
    assert!(!goes(&mut c, "10.77.3.1").0);
    assert_eq!(ask(&mut c, "follow"), "FOLLOWED");
    assert_eq!(goes(&mut c, "10.77.3.1"), (false, true));

    client("ip link set vc down");
    client("ip link set vc up");
    default_routes();
    assert!(!arrives(PUBLIC, 443), "the link returned");
    assert_eq!(ask(&mut c, "follow"), "FOLLOWED");
    assert!(arrives("224.0.0.251", 5353), "multicast came back with it");
    assert_eq!(strangers_reached(), [false; 2]);
    assert_eq!(canary().1, 1, "the agent's own to its carrier");
    assert_eq!(ask(&mut c, "stop"), "CLEAN");
    c.wait();
    teardown();
}

/// A device's name often gives a public IPv6 address before its local one. The public one is
/// refused at once, so the local one answers promptly.
#[test]
#[ignore]
fn a_device_with_a_public_and_a_local_address_answers_promptly_by_the_local_one() {
    setup();
    private_lan();
    join("2001:db8:50::2/64", "2001:db8:50::20/64");
    let _device = listener("::", 8445);
    let both = ["2001:db8:50::20", DEVICE6];
    assert_eq!(
        connect(&both, 8445).1,
        both[0],
        "public first, before the VPN"
    );
    let mut c = up();
    let (secs, got) = connect(&both, 8445);
    assert_eq!(got, DEVICE6);
    assert!(secs < 0.9, "took {secs}s");
    assert_eq!(ask(&mut c, "stop"), "CLEAN");
    c.wait();
    teardown();
}
