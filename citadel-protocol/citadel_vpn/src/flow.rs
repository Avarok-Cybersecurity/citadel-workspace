//! Which connection a packet belongs to (docs/plans/vpn/19-connection-records.md §19.2): read
//! only for a member whose connections are recorded. Protocol, addresses and ports; protocol flags
//! and content are never read.

use std::net::IpAddr;

use crate::ip::addresses;

/// Which way a packet crosses the exit.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum Way {
    FromMember,
    ToMember,
}

/// One connection of a member. Both directions give the same one.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct Flow {
    pub protocol: u8,
    pub own: IpAddr,
    /// 0 where the protocol has none, or where it could not be read.
    pub own_port: u16,
    pub destination: IpAddr,
    /// As `own_port`.
    pub port: u16,
}

/// The connection `packet` belongs to; `None` where it is not an IP packet.
pub fn flow(packet: &[u8], way: Way) -> Option<Flow> {
    let (src, dst) = addresses(packet)?;
    let (protocol, transport) = match src {
        IpAddr::V4(_) => v4_transport(packet),
        IpAddr::V6(_) => v6_transport(packet),
    };
    let (from, to) = transport
        .filter(|_| has_ports(protocol))
        .and_then(|t| Some((be16(t, 0)?, be16(t, 2)?)))
        .unwrap_or((0, 0));
    let ((own, own_port), (destination, port)) = match way {
        Way::FromMember => ((src, from), (dst, to)),
        Way::ToMember => ((dst, to), (src, from)),
    };
    Some(Flow {
        protocol,
        own,
        own_port,
        destination,
        port,
    })
}

fn be16(b: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_be_bytes([*b.get(at)?, *b.get(at + 1)?]))
}

/// TCP, UDP, DCCP, SCTP and UDP-Lite: each begins with its two ports.
fn has_ports(protocol: u8) -> bool {
    matches!(protocol, 6 | 17 | 33 | 132 | 136)
}

/// The protocol, and where it begins; no beginning in a fragment that is not the first.
fn v4_transport(packet: &[u8]) -> (u8, Option<&[u8]>) {
    let first = be16(packet, 6).is_some_and(|f| f & 0x1fff == 0);
    let header = usize::from(packet[0] & 0x0f) * 4;
    let transport = packet.get(header..).filter(|_| first && header >= 20);
    (packet[9], transport)
}

/// As `v4_transport`, past the extension headers. A chain cut short says the last kind it named.
fn v6_transport(packet: &[u8]) -> (u8, Option<&[u8]>) {
    let (mut kind, mut rest) = (packet[6], &packet[40..]);
    loop {
        let (Some(&next), Some(&len)) = (rest.first(), rest.get(1)) else {
            return (kind, None);
        };
        let len = match kind {
            0 | 43 | 60 | 135 => (usize::from(len) + 1) * 8,
            51 => (usize::from(len) + 2) * 4,
            44 => {
                if be16(rest, 2).is_none_or(|f| f & 0xfff8 != 0) {
                    return (next, None);
                }
                8
            }
            _ => return (kind, Some(rest)),
        };
        kind = next;
        let Some(after) = rest.get(len..) else {
            return (kind, None);
        };
        rest = after;
    }
}
