//! The two addresses of an IP packet, read without copying. Nothing else of a packet is read.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

/// Source and destination of a v4 or v6 packet; `None` for anything shorter than its header or
/// of another version.
pub fn addresses(packet: &[u8]) -> Option<(IpAddr, IpAddr)> {
    match packet.first()? >> 4 {
        4 if packet.len() >= 20 => {
            let a = |at: usize| {
                <[u8; 4]>::try_from(&packet[at..at + 4])
                    .ok()
                    .map(|b| IpAddr::V4(Ipv4Addr::from(b)))
            };
            Some((a(12)?, a(16)?))
        }
        6 if packet.len() >= 40 => {
            let a = |at: usize| {
                <[u8; 16]>::try_from(&packet[at..at + 16])
                    .ok()
                    .map(Ipv6Addr::from)
            };
            Some((IpAddr::V6(a(8)?), IpAddr::V6(a(24)?)))
        }
        _ => None,
    }
}

/// The IPv4 destinations an exit blocks by default (07 §7.6), none overlapping another: "this"
/// network, private, shared, loopback, link-local (which holds the cloud metadata address),
/// protocol assignments, benchmarking, multicast, and reserved with broadcast.
pub(crate) const INTERNAL_V4: [([u8; 4], u8); 11] = [
    ([0, 0, 0, 0], 8),
    ([10, 0, 0, 0], 8),
    ([100, 64, 0, 0], 10),
    ([127, 0, 0, 0], 8),
    ([169, 254, 0, 0], 16),
    ([172, 16, 0, 0], 12),
    ([192, 0, 0, 0], 24),
    ([192, 168, 0, 0], 16),
    ([198, 18, 0, 0], 15),
    ([224, 0, 0, 0], 4),
    ([240, 0, 0, 0], 4),
];

/// The IPv6 ones: unspecified, loopback, unique-local, link-local and multicast, and those that
/// carry an IPv4 address inside, by which a blocked one could be named (mapped, NAT64 well-known
/// and local, Teredo, 6to4).
pub(crate) const INTERNAL_V6: [([u16; 8], u8); 10] = [
    ([0, 0, 0, 0, 0, 0, 0, 0], 128),
    ([0, 0, 0, 0, 0, 0, 0, 1], 128),
    ([0, 0, 0, 0, 0, 0xffff, 0, 0], 96),
    ([0x64, 0xff9b, 0, 0, 0, 0, 0, 0], 96),
    ([0x64, 0xff9b, 1, 0, 0, 0, 0, 0], 48),
    ([0x2001, 0, 0, 0, 0, 0, 0, 0], 32),
    ([0x2002, 0, 0, 0, 0, 0, 0, 0], 16),
    ([0xfc00, 0, 0, 0, 0, 0, 0, 0], 7),
    ([0xfe80, 0, 0, 0, 0, 0, 0, 0], 10),
    ([0xff00, 0, 0, 0, 0, 0, 0, 0], 8),
];

/// What no exit ever lets a client reach, whatever its operator opens: link-local, and the
/// addresses at which a cloud hands a machine its credentials
/// (docs/plans/vpn/23-bypass-list-in-use.md §23.4): Alibaba's, Azure's platform, and all link-local.
pub(crate) const NEVER_V4: [([u8; 4], u8); 3] = [
    ([100, 100, 100, 200], 32),
    ([168, 63, 129, 16], 32),
    ([169, 254, 0, 0], 16),
];

/// The IPv6 ones: the IPv4 link-local ones behind NAT64, those of AWS, Google, Oracle and Akamai,
/// and link-local.
pub(crate) const NEVER_V6: [([u16; 8], u8); 6] = [
    ([0x64, 0xff9b, 0, 0, 0, 0, 0xa9fe, 0], 112),
    ([0xfd00, 0xec2, 0, 0, 0, 0, 0, 0x254], 128),
    ([0xfd20, 0xce, 0, 0, 0, 0, 0, 0x254], 128),
    ([0xfd00, 0xc1, 0, 0, 0, 0, 0xa9fe, 0xa9fe], 128),
    ([0xfd00, 0xa9fe, 0xa9fe, 0, 0, 0, 0, 1], 128),
    ([0xfe80, 0, 0, 0, 0, 0, 0, 0], 10),
];

/// Whether `ip` is a destination an exit blocks by default: private and the like.
pub fn is_internal(ip: IpAddr) -> bool {
    among(ip, &INTERNAL_V4, &INTERNAL_V6)
}

/// Whether `ip` is a destination an exit always blocks.
pub fn is_never_served(ip: IpAddr) -> bool {
    among(ip, &NEVER_V4, &NEVER_V6)
}

fn among(ip: IpAddr, v4: &[([u8; 4], u8)], v6: &[([u16; 8], u8)]) -> bool {
    match ip {
        IpAddr::V4(a) => v4.iter().any(|(net, prefix)| {
            let differs = u32::from(a) ^ u32::from(Ipv4Addr::from(*net));
            differs >> (32 - prefix) == 0
        }),
        IpAddr::V6(a) => v6.iter().any(|(net, prefix)| {
            let differs = u128::from(a) ^ u128::from(Ipv6Addr::from(*net));
            differs >> (128 - prefix) == 0
        }),
    }
}

#[cfg(test)]
pub(crate) fn v4_packet(src: [u8; 4], dst: [u8; 4], len: usize) -> Vec<u8> {
    let mut p = vec![0u8; len.max(20)];
    p[0] = 0x45;
    p[12..16].copy_from_slice(&src);
    p[16..20].copy_from_slice(&dst);
    p
}

#[cfg(test)]
pub(crate) fn v6_packet(src: Ipv6Addr, dst: Ipv6Addr) -> Vec<u8> {
    let mut p = vec![0u8; 40];
    p[0] = 0x60;
    p[8..24].copy_from_slice(&src.octets());
    p[24..40].copy_from_slice(&dst.octets());
    p
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_both_families_and_refuses_the_rest() {
        let p = v4_packet([10, 0, 0, 1], [1, 1, 1, 1], 20);
        assert_eq!(
            addresses(&p),
            Some(("10.0.0.1".parse().unwrap(), "1.1.1.1".parse().unwrap()))
        );
        let six = v6_packet("fd00::1".parse().unwrap(), "2001:db8::1".parse().unwrap());
        assert_eq!(
            addresses(&six).unwrap().1,
            "2001:db8::1".parse::<IpAddr>().unwrap()
        );
        assert_eq!(addresses(&p[..19]), None);
        assert_eq!(addresses(&[0x50; 40]), None);
        assert_eq!(addresses(&[]), None);
    }

    #[test]
    fn internal_destinations() {
        for s in [
            "10.1.1.1",
            "192.168.0.1",
            "169.254.169.254",
            "127.0.0.1",
            "100.64.0.1",
            "fd00::1",
            "fe80::1",
            "::1",
            "ff02::1",
            "0.1.2.3",
            "192.0.0.8",
            "198.19.255.255",
            "255.255.255.255",
            "::",
            "::ffff:9.9.9.9",
            "64:ff9b::909:909",
            "2001::1",
            "2002:909:909::1",
        ] {
            assert!(is_internal(s.parse().unwrap()), "{s}");
        }
        for s in [
            "1.1.1.1",
            "9.9.9.9",
            "192.0.1.1",
            "198.20.0.1",
            "2001:4860::8888",
            "2003:e1:1::7",
        ] {
            assert!(!is_internal(s.parse().unwrap()), "{s}");
        }
    }
}
