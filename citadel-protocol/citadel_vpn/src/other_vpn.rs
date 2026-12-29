//! Another VPN on the same machine (docs/plans/vpn/06-client-os.md §6.7). A full tunnel blocks
//! its traffic, so the person is told. What makes one is the kind of its interface, never the
//! address alone: a carrier hands out 100.64.0.0/10 on ordinary Wi-Fi and mobile links.

use std::net::IpAddr;

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum LinkKind {
    /// A program's or the OS's tunnel: tun, WireGuard, IPsec.
    Tunnel,
    /// Everything else, and anything whose kind is not certain (ppp is a modem's as often as a
    /// VPN's).
    Other,
}

/// One interface as the machine reports it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Link {
    pub name: String,
    pub kind: LinkKind,
    pub up: bool,
    pub addrs: Vec<IpAddr>,
}

/// macOS names its interfaces by kind.
pub fn macos_kind(name: &str) -> LinkKind {
    let tunnel = ["utun", "ipsec", "tun", "tap"].iter().any(|kind| {
        name.strip_prefix(kind)
            .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
    });
    match tunnel {
        true => LinkKind::Tunnel,
        false => LinkKind::Other,
    }
}

fn link_local(addr: &IpAddr) -> bool {
    match addr {
        IpAddr::V4(a) => a.is_link_local(),
        IpAddr::V6(a) => a.segments()[0] & 0xffc0 == 0xfe80,
    }
}

/// The interfaces of other VPNs in use: a tunnel, up, not one of `ours`, and holding an address
/// of its own. The OS keeps idle tunnels up with only a link-local address; those carry nothing
/// of the person's.
pub fn other_vpns(links: &[Link], ours: &[String]) -> Vec<String> {
    links
        .iter()
        .filter(|l| l.kind == LinkKind::Tunnel && l.up && !ours.contains(&l.name))
        .filter(|l| l.addrs.iter().any(|a| !link_local(a)))
        .map(|l| l.name.clone())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn link(name: &str, kind: LinkKind, addrs: &[&str]) -> Link {
        Link {
            name: name.into(),
            kind,
            up: true,
            addrs: addrs.iter().map(|a| a.parse().unwrap()).collect(),
        }
    }

    #[test]
    fn a_tunnel_with_an_address_is_another_vpn_whatever_its_range() {
        for addr in ["100.101.102.103", "10.8.0.2", "fd7a:115c::1"] {
            let links = [link("utun5", LinkKind::Tunnel, &["fe80::1", addr])];
            assert_eq!(other_vpns(&links, &[]), ["utun5"], "{addr}");
        }
    }

    #[test]
    fn a_carriers_shared_address_on_an_ordinary_link_is_not() {
        let links = [
            link("en0", LinkKind::Other, &["100.72.3.4"]),
            link("wwan0", LinkKind::Other, &["100.90.1.2"]),
            link("ppp0", macos_kind("ppp0"), &["100.90.1.2"]),
        ];
        assert_eq!(other_vpns(&links, &[]), Vec::<String>::new());
    }

    #[test]
    fn idle_system_tunnels_a_tunnel_that_is_down_and_our_own_are_not() {
        let mut down = link("utun6", LinkKind::Tunnel, &["10.8.0.2"]);
        down.up = false;
        let links = [
            link("utun0", LinkKind::Tunnel, &["fe80::1"]),
            link("ipsec0", LinkKind::Tunnel, &[]),
            down,
            link("utun7", LinkKind::Tunnel, &["10.77.0.9"]),
        ];
        assert_eq!(other_vpns(&links, &["utun7".into()]), Vec::<String>::new());
    }

    #[test]
    fn macos_kinds_are_whole_names() {
        for t in ["utun0", "utun12", "ipsec0", "tap1"] {
            assert_eq!(macos_kind(t), LinkKind::Tunnel, "{t}");
        }
        for o in ["en0", "bridge100", "ppp0", "pdp_ip0", "utun", "utunnel0"] {
            assert_eq!(macos_kind(o), LinkKind::Other, "{o}");
        }
    }
}
