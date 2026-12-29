//! The networks an exit's own machine stands in (docs/plans/vpn/07-exit.md §7.6), read where the
//! host says: what an exit that blocks private destinations blocks beside them.

use citadel_vpn::ip::is_internal;
use citadel_vpn::{IfAddr, IpNet, OwnNetworks};
use std::io;
use std::net::IpAddr;
use std::sync::Arc;

/// Where the machine's own networks are read: once as an exit starts, and again while it runs.
pub trait MachineNetworks: Send + Sync {
    fn own(&self) -> io::Result<OwnNetworks>;
}

/// This machine, by its interfaces.
#[derive(Clone)]
pub struct ThisMachine {
    /// The public addresses others see it at that no interface holds: its router's. The host
    /// says which it knows of now.
    pub seen_as: Arc<dyn Fn() -> Vec<IpAddr> + Send + Sync>,
}

impl MachineNetworks for ThisMachine {
    fn own(&self) -> io::Result<OwnNetworks> {
        let on_it = if_addrs::get_if_addrs()?.into_iter().map(|i| match i.addr {
            if_addrs::IfAddr::V4(v4) => (IpAddr::V4(v4.ip), v4.prefixlen),
            if_addrs::IfAddr::V6(v6) => (IpAddr::V6(v6.ip), v6.prefixlen),
        });
        Ok(own_of(on_it, (self.seen_as)()))
    }
}

/// The networks to block of a machine whose interfaces hold `on_it` and which is `seen_as`: each
/// public IPv6 network it is on, whose addresses its neighbours hold, and each public address of
/// its own. What is not public is blocked for every exit.
fn own_of(on_it: impl IntoIterator<Item = (IpAddr, u8)>, seen_as: Vec<IpAddr>) -> OwnNetworks {
    let on_it = on_it
        .into_iter()
        .filter(|(addr, _)| !is_internal(*addr))
        .filter_map(|(addr, prefix)| match addr {
            IpAddr::V4(_) => Some(IpNet::host(addr)),
            IpAddr::V6(_) => IfAddr::new(addr, prefix).map(|a| a.network()).ok(),
        });
    let seen_as = seen_as.into_iter().map(IpNet::host);
    OwnNetworks::new(&on_it.chain(seen_as).collect::<Vec<_>>())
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
                at("198.51.100.4", 24),
            ],
            vec!["203.0.113.7".parse().unwrap()],
        );
        for neighbour in ["2003:e1:1::9", "198.51.100.4", "203.0.113.7"] {
            assert!(own.contains(neighbour.parse().unwrap()), "{neighbour}");
        }
        for other in ["2003:e1:2::9", "198.51.100.5", "203.0.113.8", "9.9.9.9"] {
            assert!(!own.contains(other.parse().unwrap()), "{other}");
        }
    }

    #[test]
    fn this_machine_is_read() {
        let none = ThisMachine {
            seen_as: Arc::new(Vec::new),
        };
        assert!(none.own().is_ok());
    }
}
