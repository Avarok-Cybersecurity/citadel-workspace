//! The local network in the rules (06 §6.5). Both renderings are read as what they are, a
//! first-match list, and asked about real packets, so an order or a range that lets the wrong one
//! out fails here whichever renderer wrote it.

use std::net::IpAddr;

use citadel_vpn::{FirewallRule, IpNet};

use crate::core::packet::{nft_lets_out, pf_lets_out, Out};
use crate::core::rules::Rules;
use crate::core::{nft, pf};

fn rules(device: Option<&str>, v6_exit: bool, local_network: bool) -> Rules {
    let net = |a: &str, p| IpNet::new(a.parse().unwrap(), p).unwrap();
    let resolvers = vec!["10.77.0.1".parse().unwrap()];
    let mut all = vec![FirewallRule::DnsOnlyTo { resolvers }];
    if !v6_exit {
        all.push(FirewallRule::RefuseIpv6);
    }
    all.push(FirewallRule::TunnelOnly { local_network });
    Rules {
        rules: all,
        device: device.map(str::to_owned),
        carriers: vec!["203.0.113.7".parse().unwrap()],
        reserved: vec![net("10.77.0.0", 16)],
    }
}

/// Whether a packet to `to`, by `dev`, leaves. Both firewalls must agree.
fn leaves(r: &Rules, dev: &str, to: &str, port: u16) -> bool {
    let out = Out {
        dev,
        to: to.parse::<IpAddr>().unwrap(),
        port,
    };
    let n = nft_lets_out(&nft::render(r).unwrap().unwrap(), &out);
    let p = pf_lets_out(&pf::render(r).unwrap().unwrap(), &out);
    assert_eq!(n, p, "nft and pf disagree on {to}:{port} by {dev}");
    n
}

const LOCAL: [&str; 9] = [
    "192.168.1.20",
    "10.3.0.4",
    "172.20.0.9",
    "192.168.1.255",
    "255.255.255.255",
    "224.0.0.251",
    "fe80::1234",
    "fd00:1::20",
    "ff02::fb",
];

/// Up or blocked, whatever the exit's families: the option alone decides.
#[test]
fn the_option_alone_decides_the_local_network() {
    for device in [Some("tun7"), None] {
        for v6_exit in [true, false] {
            for on in [true, false] {
                let r = rules(device, v6_exit, on);
                for to in LOCAL {
                    let why = format!("{to} device={device:?} v6_exit={v6_exit} on={on}");
                    assert_eq!(leaves(&r, "eth0", to, 445), on, "{why}");
                    // mDNS is multicast, never a DNS query to a resolver.
                    assert_eq!(leaves(&r, "eth0", to, 5353), on, "{why}");
                }
            }
        }
    }
}

/// A Wi-Fi can call any addresses "local", and a carrier's shared range is not a LAN.
#[test]
fn a_public_or_shared_address_never_leaves_outside_whatever_the_route_says() {
    for device in [Some("tun7"), None] {
        let r = rules(device, true, true);
        for to in ["8.8.8.8", "100.64.0.9", "172.32.0.1", "2001:db8:5::1"] {
            assert!(!leaves(&r, "eth0", to, 443), "{to} {device:?}");
            assert_eq!(leaves(&r, "tun7", to, 443), device.is_some(), "{to}");
        }
    }
}

#[test]
fn the_exits_own_addresses_never_leave_outside_even_as_a_local_network() {
    for device in [Some("tun7"), None] {
        let r = rules(device, true, true);
        assert!(!leaves(&r, "eth0", "10.77.3.4", 443), "{device:?}");
        assert!(leaves(&r, "eth0", "10.78.3.4", 443), "{device:?}");
    }
    assert!(leaves(
        &rules(Some("tun7"), true, true),
        "tun7",
        "10.77.3.4",
        443
    ));
}

#[test]
fn the_local_network_never_opens_dns() {
    let routers = ["192.168.1.1", "10.0.0.1", "fe80::1", "fd00:1::1"];
    let mut no_resolver = rules(Some("tun7"), true, true);
    no_resolver.rules.remove(0);
    for r in [
        rules(Some("tun7"), true, true),
        rules(None, true, true),
        no_resolver,
    ] {
        for to in routers {
            for port in [53, 853] {
                assert!(!leaves(&r, "eth0", to, port), "{to}:{port} {r:?}");
            }
        }
    }
    let up = rules(Some("tun7"), true, true);
    assert!(leaves(&up, "tun7", "10.77.0.1", 53));
    assert!(!leaves(&up, "tun7", "9.9.9.9", 53), "not the resolver's");
}

/// Without IPv6 at the exit, a unique-local address the tunnel's route caught is refused at
/// once, not sent into a tunnel that cannot carry it.
#[test]
fn ipv6_with_nowhere_to_go_is_refused_in_the_tunnel_too() {
    let r = rules(Some("tun7"), false, true);
    for to in ["2001:db8:5::1", "fd99::1"] {
        assert!(!leaves(&r, "tun7", to, 443), "{to}");
    }
}
