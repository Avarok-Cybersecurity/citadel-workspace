//! What the real-device tests share: an IPv4 UDP packet, and waiting for one on a source.
#![allow(dead_code)]

use citadel_tun::OsPacketSource;
use citadel_vpn::Packet;
use futures::StreamExt;
use std::net::Ipv4Addr;

pub fn checksum(header: &[u8]) -> u16 {
    let mut sum: u32 = header
        .chunks(2)
        .map(|c| u32::from(u16::from_be_bytes([c[0], c[1]])))
        .sum();
    while sum > 0xffff {
        sum = (sum & 0xffff) + (sum >> 16);
    }
    !(sum as u16)
}

/// An IPv4 UDP packet; a zero UDP checksum means "none", which IPv4 allows.
pub fn udp(src: Ipv4Addr, dst: Ipv4Addr, sport: u16, dport: u16, payload: &[u8]) -> Vec<u8> {
    let total = 28 + payload.len();
    let mut p = vec![0u8; total];
    p[0] = 0x45;
    p[2..4].copy_from_slice(&(total as u16).to_be_bytes());
    p[8] = 64;
    p[9] = 17;
    p[12..16].copy_from_slice(&src.octets());
    p[16..20].copy_from_slice(&dst.octets());
    let c = checksum(&p[..20]);
    p[10..12].copy_from_slice(&c.to_be_bytes());
    p[20..22].copy_from_slice(&sport.to_be_bytes());
    p[22..24].copy_from_slice(&dport.to_be_bytes());
    p[24..26].copy_from_slice(&((8 + payload.len()) as u16).to_be_bytes());
    p[28..].copy_from_slice(payload);
    p
}

pub async fn next_udp_to(source: &mut OsPacketSource, dst: Ipv4Addr) -> Packet {
    loop {
        let p = source
            .next()
            .await
            .expect("the source ended")
            .expect("a read");
        if p.0.len() >= 28 && p.0[0] >> 4 == 4 && p.0[9] == 17 && p.0[16..20] == dst.octets() {
            return p;
        }
    }
}
