//! The local network (docs/plans/vpn/06-client-os.md §6.3, §6.5): the one list of ranges that
//! "Reach devices on my local network" may send outside the tunnel, and which tunnel routes keep
//! everything else inside it whatever the network a machine joins hands out. The machine reaches
//! its own network by its own connected route; nothing here, and nothing in a Plan, adds one.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

use crate::net::IpNet;

/// Private, link-local, multicast and broadcast. Shared address space (100.64.0.0/10) is not
/// here: it is a carrier's or another VPN's, never a home's or an office's.
const V4: [([u8; 4], u8); 6] = [
    ([10, 0, 0, 0], 8),
    ([169, 254, 0, 0], 16),
    ([172, 16, 0, 0], 12),
    ([192, 168, 0, 0], 16),
    ([224, 0, 0, 0], 4),
    ([255, 255, 255, 255], 32),
];
/// Link-local, unique-local and multicast.
const V6: [(u16, u8); 3] = [(0xfe80, 10), (0xfc00, 7), (0xff00, 8)];

/// Every range that may be reached outside the tunnel, IPv4 first.
pub fn local_ranges() -> Vec<IpNet> {
    let v4 = V4.map(|(a, p)| (IpAddr::V4(Ipv4Addr::from(a)), p));
    let v6 = V6.map(|(a, p)| (IpAddr::V6(Ipv6Addr::new(a, 0, 0, 0, 0, 0, 0, 0)), p));
    v4.into_iter()
        .chain(v6)
        .map(|(addr, prefix)| IpNet::new(addr, prefix).expect("literal"))
        .collect()
}

/// Whether every address of `net` is in one of [`local_ranges`]. A network that only reaches into
/// one (`0.0.0.0/1`) is not.
pub fn is_local(net: &IpNet) -> bool {
    local_ranges().iter().any(|range| range.covers(net))
}

/// The tunnel routes that beat the machine's own `outside` routes wherever one would carry what
/// belongs in the tunnel: a public network called local, or a private one that takes in the
/// exit's own addresses or resolvers (`reserved`). The longest prefix wins, so an outside route
/// is beaten by its two halves, and by the reserved network itself where that is narrower. One
/// address has no halves: it is asked for as it is, and where the machine keeps its own route the
/// firewall still blocks it.
pub fn tunnel_covers(outside: &[IpNet], reserved: &[IpNet]) -> Vec<IpNet> {
    let mut covers = Vec::new();
    for route in outside.iter().filter(|r| r.prefix() > 0) {
        if !is_local(route) {
            covers.extend(route.halves());
            continue;
        }
        for r in reserved.iter().filter(|r| r.overlaps(route)) {
            match route.covers(r) && route != r {
                true => covers.push(*r),
                false => covers.extend(route.halves()),
            }
        }
    }
    let key = |n: &IpNet| (n.addr(), n.prefix());
    covers.sort_by_key(key);
    covers.dedup();
    covers
}

/// `nets` without those another of them covers: one list with no overlap in it.
pub fn widest(nets: &[IpNet]) -> Vec<IpNet> {
    let mut kept: Vec<IpNet> = Vec::new();
    for net in nets {
        if kept.iter().any(|k| k.covers(net)) {
            continue;
        }
        kept.retain(|k| !net.covers(k));
        kept.push(*net);
    }
    kept
}
