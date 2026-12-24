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

/// Whether `ip` is a destination an exit blocks by default (07 §7.6): private, shared, loopback,
/// link-local (which holds the cloud metadata address), multicast, unspecified or unique-local.
pub fn is_internal(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(a) => {
            let shared = a.octets()[0] == 100 && (a.octets()[1] & 0xc0) == 64;
            a.is_private()
                || shared
                || a.is_loopback()
                || a.is_link_local()
                || a.is_multicast()
                || a.is_broadcast()
                || a.is_unspecified()
        }
        IpAddr::V6(a) => {
            let first = a.segments()[0];
            a.is_loopback()
                || a.is_multicast()
                || a.is_unspecified()
                || (first & 0xfe00) == 0xfc00
                || (first & 0xffc0) == 0xfe80
        }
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
        ] {
            assert!(is_internal(s.parse().unwrap()), "{s}");
        }
        for s in ["1.1.1.1", "9.9.9.9", "2001:4860::8888"] {
            assert!(!is_internal(s.parse().unwrap()), "{s}");
        }
    }
}
