use crate::local_net::*;
use crate::net::IpNet;

fn net(s: &str) -> IpNet {
    let (a, p) = s.split_once('/').unwrap();
    IpNet::new(a.parse().unwrap(), p.parse().unwrap()).unwrap()
}

fn nets(all: &[&str]) -> Vec<IpNet> {
    all.iter().map(|s| net(s)).collect()
}

#[test]
fn only_private_link_local_and_multicast_networks_are_local() {
    for yes in [
        "192.168.1.0/24",
        "10.0.0.0/8",
        "172.31.0.0/16",
        "169.254.0.0/16",
        "224.0.0.251/32",
        "255.255.255.255/32",
        "fe80::/64",
        "fd12:3456::/64",
        "ff02::fb/128",
    ] {
        assert!(is_local(&net(yes)), "{yes}");
    }
    for no in [
        "100.64.0.0/10",
        "100.100.7.0/24",
        "8.8.8.0/24",
        "203.0.113.0/24",
        "172.32.0.0/16",
        "10.0.0.0/7",
        "0.0.0.0/1",
        "0.0.0.0/0",
        "::/0",
        "2001:db8:1::/64",
        "fe00::/7",
    ] {
        assert!(!is_local(&net(no)), "{no}");
    }
}

#[test]
fn a_public_network_called_local_is_beaten_by_its_halves() {
    assert_eq!(
        tunnel_covers(&nets(&["8.8.8.0/24"]), &[]),
        nets(&["8.8.8.0/25", "8.8.8.128/25"])
    );
    assert_eq!(
        tunnel_covers(&nets(&["2001:db8:1::/64"]), &[]),
        nets(&["2001:db8:1::/65", "2001:db8:1:0:8000::/65"])
    );
    // DHCP's option 121 can hand out our own halves: they too are beaten.
    assert_eq!(
        tunnel_covers(&nets(&["0.0.0.0/1"]), &[]),
        nets(&["0.0.0.0/2", "64.0.0.0/2"])
    );
    assert_eq!(
        tunnel_covers(&nets(&["9.9.9.9/32"]), &[]),
        nets(&["9.9.9.9/32"])
    );
}

#[test]
fn an_ordinary_lan_and_the_default_route_are_left_alone() {
    let outside = nets(&[
        "0.0.0.0/0",
        "::/0",
        "192.168.1.0/24",
        "fe80::/64",
        "fd00:1::/64",
    ]);
    let reserved = nets(&["10.77.0.0/16", "9.9.9.9/32"]);
    assert_eq!(tunnel_covers(&outside, &reserved), vec![]);
}

#[test]
fn a_private_network_never_takes_the_exits_addresses_or_resolvers() {
    let reserved = nets(&["10.77.0.0/16"]);
    // Wider: the reserved network is the narrower one.
    assert_eq!(tunnel_covers(&nets(&["10.0.0.0/8"]), &reserved), reserved);
    // The same, or inside it: beaten by its halves.
    assert_eq!(
        tunnel_covers(&nets(&["10.77.0.0/16"]), &reserved),
        nets(&["10.77.0.0/17", "10.77.128.0/17"])
    );
    assert_eq!(
        tunnel_covers(&nets(&["10.77.3.0/24"]), &reserved),
        nets(&["10.77.3.0/25", "10.77.3.128/25"])
    );
}

#[test]
fn widest_keeps_no_overlap() {
    assert_eq!(
        widest(&nets(&[
            "10.77.0.1/32",
            "10.77.0.0/16",
            "9.9.9.9/32",
            "10.77.0.2/32"
        ])),
        nets(&["10.77.0.0/16", "9.9.9.9/32"])
    );
}
