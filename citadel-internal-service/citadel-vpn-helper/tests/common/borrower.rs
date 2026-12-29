//! A borrower's packets, written to the exit's device and read from it as the agent does.

use std::fs::File;
use std::io::{Read, Write};
use std::net::Ipv4Addr;
use std::os::fd::OwnedFd;
use std::time::{Duration, Instant};

pub const BORROWER: &str = "10.91.7.2";
/// Where the network's side answers UDP and TCP, and what a borrower's packets come from.
pub const PORT: u16 = 7007;
pub const FROM: u16 = 40_000;

fn sum(bytes: &[u8]) -> u16 {
    let words = bytes
        .chunks(2)
        .map(|w| u32::from(w[0]) << 8 | u32::from(w[1]));
    let mut s: u32 = words.sum();
    while s > 0xffff {
        s = (s & 0xffff) + (s >> 16);
    }
    !(s as u16)
}

fn ipv4(protocol: u8, from: Ipv4Addr, to: Ipv4Addr, body: &[u8]) -> Vec<u8> {
    let mut p = vec![
        0x45,
        0,
        0,
        20 + body.len() as u8,
        0,
        0,
        0,
        0,
        64,
        protocol,
        0,
        0,
    ];
    p.extend(from.octets());
    p.extend(to.octets());
    let check = sum(&p);
    p[10..12].copy_from_slice(&check.to_be_bytes());
    p.extend(body);
    p
}

/// One UDP datagram of a borrower; no checksum of its own, as IPv4 allows.
fn udp(from: Ipv4Addr, to: Ipv4Addr) -> Vec<u8> {
    let mut b = [FROM.to_be_bytes(), PORT.to_be_bytes()].concat();
    b.extend([0, 12, 0, 0]);
    b.extend(b"ping");
    ipv4(17, from, to, &b)
}

/// The first segment of a borrower's TCP connection.
fn syn(from: Ipv4Addr, to: Ipv4Addr, port: u16) -> Vec<u8> {
    let mut b = [FROM.to_be_bytes(), port.to_be_bytes()].concat();
    b.extend([0, 0, 0, 1, 0, 0, 0, 0, 0x50, 2, 0xff, 0xff, 0, 0, 0, 0]);
    let mut checked = [from.octets(), to.octets(), [0, 6, 0, 20]].concat();
    checked.extend(&b);
    let check = sum(&checked);
    b[16..18].copy_from_slice(&check.to_be_bytes());
    ipv4(6, from, to, &b)
}

/// An empty UDP datagram to `fd20::99` from an address no pool has.
pub fn v6() -> Vec<u8> {
    let address = |a: &str| a.parse::<std::net::Ipv6Addr>().unwrap().octets();
    let (from, to) = (address("fd91::2"), address("fd20::99"));
    let mut b = [FROM.to_be_bytes(), PORT.to_be_bytes()].concat();
    b.extend([0, 8, 0, 0]);
    let mut checked = [&from[..], &to[..], &[0, 0, 0, 8, 0, 0, 0, 17]].concat();
    checked.extend(&b);
    let check = sum(&checked);
    b[6..8].copy_from_slice(&check.to_be_bytes());
    let mut p = vec![0x60, 0, 0, 0, 0, 8, 17, 64];
    p.extend(from);
    p.extend(to);
    p.extend(b);
    p
}

/// The next packet out of the device that `wanted` takes, within a second; `sent`, if any, is
/// written again until then.
pub fn comes(device: &mut File, sent: Option<&[u8]>, wanted: impl Fn(&[u8]) -> bool) -> bool {
    let start = Instant::now();
    let mut writes = 0;
    let mut buf = [0u8; 2048];
    while start.elapsed() < Duration::from_secs(1) {
        if let Some(packet) = sent.filter(|_| start.elapsed().as_millis() >= writes * 250) {
            device.write_all(packet).unwrap();
            writes += 1;
        }
        match device.read(&mut buf) {
            Ok(n) if n >= 28 && buf[0] == 0x45 && wanted(&buf[..n]) => return true,
            _ => std::thread::sleep(Duration::from_millis(10)),
        }
    }
    false
}

pub fn of(from: Ipv4Addr, protocol: u8) -> impl Fn(&[u8]) -> bool {
    move |p| p[9] == protocol && p[12..16] == from.octets()
}

/// Whether an answer from `to` comes back to `from`.
pub fn reaches(device: &mut File, from: &str, to: &str) -> bool {
    let to: Ipv4Addr = to.parse().unwrap();
    let packet = udp(from.parse().unwrap(), to);
    comes(device, Some(&packet), of(to, 17))
}

/// Whether a TCP port answers that it is open.
pub fn opens(device: &mut File, to: &str, port: u16) -> bool {
    let to: Ipv4Addr = to.parse().unwrap();
    let packet = syn(BORROWER.parse().unwrap(), to, port);
    let tcp = of(to, 6);
    comes(device, Some(&packet), |p| {
        p.len() >= 40 && tcp(p) && p[33] == 0x12
    })
}

/// The handed-over device, read without waiting.
pub fn file(device: OwnedFd) -> File {
    let file = File::from(device);
    let nonblocking = nix::fcntl::OFlag::O_NONBLOCK;
    nix::fcntl::fcntl(&file, nix::fcntl::FcntlArg::F_SETFL(nonblocking)).unwrap();
    file
}
