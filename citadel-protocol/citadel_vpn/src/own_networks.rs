//! The exit machine's own networks and addresses (docs/plans/vpn/07-exit.md §7.6): what an exit
//! that blocks private destinations blocks beside them. Devices on its network hold public IPv6
//! addresses, and its router answers at its public one, so no fixed range names them. Rendered as
//! two sets of the exit's table, which are refilled in place when the machine's networks change.

use std::fmt::Write;
use std::net::IpAddr;

use crate::local_net::widest;
use crate::net::IpNet;
use crate::ruleset::TABLE;

/// The names of the two sets, IPv4 and IPv6.
pub(crate) const SETS: [(&str, &str); 2] = [("own4", "ipv4_addr"), ("own6", "ipv6_addr")];

/// The machine's own networks, with no overlap among them, in one order.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct OwnNetworks(Vec<IpNet>);

impl OwnNetworks {
    pub fn new(nets: &[IpNet]) -> Self {
        let mut nets = widest(nets);
        nets.sort_by_key(|n| (n.addr(), n.prefix()));
        Self(nets)
    }

    pub fn nets(&self) -> &[IpNet] {
        &self.0
    }

    pub fn contains(&self, ip: IpAddr) -> bool {
        self.0.iter().any(|n| n.contains(ip))
    }

    /// The elements of the set for one family; `None` when it has none.
    fn elements(&self, v4: bool) -> Option<String> {
        let nets: Vec<String> = self
            .0
            .iter()
            .filter(|n| n.addr().is_ipv4() == v4)
            .map(|n| format!("{}/{}", n.addr(), n.prefix()))
            .collect();
        (!nets.is_empty()).then(|| nets.join(", "))
    }

    /// The two sets, as the exit's table declares them.
    pub(crate) fn sets(&self) -> String {
        let mut t = String::new();
        for ((name, kind), v4) in SETS.into_iter().zip([true, false]) {
            let _ = write!(t, "  set {name} {{\n    type {kind}; flags interval;");
            if let Some(elements) = self.elements(v4) {
                let _ = write!(t, " elements = {{ {elements} }}");
            }
            t.push_str("\n  }\n");
        }
        t
    }

    /// The commands that refill both sets of a running exit's table, in one transaction. The
    /// table's rules, and what they have counted, stay.
    pub fn refill(&self) -> String {
        let mut t = String::new();
        for ((name, _), v4) in SETS.into_iter().zip([true, false]) {
            let _ = writeln!(t, "flush set inet {TABLE} {name}");
            if let Some(elements) = self.elements(v4) {
                let _ = writeln!(t, "add element inet {TABLE} {name} {{ {elements} }}");
            }
        }
        t
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn own(nets: &[(&str, u8)]) -> OwnNetworks {
        let nets: Vec<IpNet> = nets
            .iter()
            .map(|(a, p)| IpNet::new(a.parse().unwrap(), *p).unwrap())
            .collect();
        OwnNetworks::new(&nets)
    }

    #[test]
    fn a_refill_empties_both_sets_and_fills_those_that_have_networks() {
        let six = own(&[("2003:e1:1::", 64)]);
        assert_eq!(
            six.refill(),
            "flush set inet citadel_vpn own4\n\
             flush set inet citadel_vpn own6\n\
             add element inet citadel_vpn own6 { 2003:e1:1::/64 }\n"
        );
    }

    /// nftables refuses a set whose intervals overlap.
    #[test]
    fn an_address_in_a_network_already_named_is_not_named_twice() {
        let both = own(&[
            ("2003:e1:1::7", 128),
            ("2003:e1:1::", 64),
            ("203.0.113.7", 32),
        ]);
        assert_eq!(both, own(&[("203.0.113.7", 32), ("2003:e1:1::", 64)]));
        assert!(both.contains("2003:e1:1::9".parse().unwrap()));
        assert!(!both.contains("203.0.113.8".parse().unwrap()));
    }
}
