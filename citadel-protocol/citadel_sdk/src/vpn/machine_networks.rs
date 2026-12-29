//! The networks an exit's own machine stands in (docs/plans/vpn/07-exit.md §7.6), read where the
//! host says: what an exit that blocks private destinations blocks beside them.

use citadel_vpn::ip::is_internal;
use citadel_vpn::{IfAddr, IpNet, OwnNetworks};
use citadel_wire::udp_traversal::seen_at::SEEN_AT;
use std::io;
use std::net::IpAddr;

/// Where the machine's own networks are read: once as an exit starts, and again while it runs.
pub trait MachineNetworks: Send + Sync {
    fn own(&self) -> io::Result<OwnNetworks>;
}

/// This machine: the networks its interfaces are on, and where servers outside last saw it.
pub struct ThisMachine;

impl MachineNetworks for ThisMachine {
    fn own(&self) -> io::Result<OwnNetworks> {
        let on_it = if_addrs::get_if_addrs()?.into_iter().map(|i| match i.addr {
            if_addrs::IfAddr::V4(v4) => (IpAddr::V4(v4.ip), v4.prefixlen),
            if_addrs::IfAddr::V6(v6) => (IpAddr::V6(v6.ip), v6.prefixlen),
        });
        Ok(own_of(on_it, SEEN_AT.get()))
    }
}

/// The longest prefix a link's IPv6 network has (RFC 4291 §2.5.1): an address given alone, as a
/// /128, is still one of its link's.
const LINK_V6: u8 = 64;

/// The networks to block of a machine whose interfaces hold `on_it` and which was seen at `seen_at`: each
/// public IPv6 network it is on, whose addresses its neighbours hold, and each public address of
/// its own. What is not public is blocked for every exit.
fn own_of(on_it: impl IntoIterator<Item = (IpAddr, u8)>, seen_at: Vec<IpAddr>) -> OwnNetworks {
    let on_it = on_it
        .into_iter()
        .filter(|(addr, _)| !is_internal(*addr))
        .filter_map(|(addr, prefix)| match addr {
            IpAddr::V4(_) => Some(IpNet::host(addr)),
            IpAddr::V6(_) => IfAddr::new(addr, prefix.min(LINK_V6))
                .map(|a| a.network())
                .ok(),
        });
    let seen_at = seen_at.into_iter().map(IpNet::host);
    OwnNetworks::new(&on_it.chain(seen_at).collect::<Vec<_>>())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_public_networks_it_is_on_and_the_addresses_it_is_seen_at_are_its_own() {
        let at = |addr: &str, prefix| (addr.parse::<IpAddr>().unwrap(), prefix);
        let own = own_of(
            [
                at("127.0.0.1", 8),
                at("192.168.1.7", 24),
                at("fe80::1", 64),
                at("2003:e1:1::7", 64),
                at("2003:e1:3::7", 128),
                at("198.51.100.4", 24),
            ],
            vec!["203.0.113.7".parse().unwrap()],
        );
        for neighbour in [
            "2003:e1:1::9",
            "2003:e1:3::9",
            "198.51.100.4",
            "203.0.113.7",
        ] {
            assert!(own.contains(neighbour.parse().unwrap()), "{neighbour}");
        }
        for other in ["2003:e1:2::9", "198.51.100.5", "203.0.113.8", "9.9.9.9"] {
            assert!(!own.contains(other.parse().unwrap()), "{other}");
        }
    }

    #[test]
    fn this_machine_is_read_with_where_it_was_seen() {
        let seen: IpAddr = "203.0.113.7".parse().unwrap();
        SEEN_AT.put([seen]);
        assert!(ThisMachine.own().unwrap().contains(seen));
    }
}
