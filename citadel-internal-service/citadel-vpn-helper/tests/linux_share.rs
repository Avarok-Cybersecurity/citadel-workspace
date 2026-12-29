//! This computer's line, lent: a real device, table, routes and switches in network namespaces, as
//! root. The child is the lender's helper and its agent in one; the borrower's packets are written
//! to the device it was handed, as the agent writes them. Beside it the machine's own full tunnel.
#![cfg(target_os = "linux")]

mod common;

use std::io::{BufRead, Read, Write};
use std::net::Ipv4Addr;
use std::time::{Duration, Instant};

use citadel_vpn::{ExitRules, IpNet, MasqueradePorts, OnAgentGone, VPN_MTU};
use citadel_vpn_helper::core::share::ClientHas;
use citadel_vpn_helper::engine::Engine;
use citadel_vpn_helper::lender::Lender;
use citadel_vpn_helper::os::journal_file::{FileJournal, ShareFile};
use citadel_vpn_helper::os::linux::LinuxOs;
use citadel_vpn_helper::os::linux_share::LinuxShare;
use citadel_vpn_helper_client::share::ShareOn;

use common::child::spawn;
use common::*;

const OUTSIDE: &str = "198.51.100.7";
const PORT: u16 = 7007;

fn net(addr: &str, prefix: u8) -> IpNet {
    IpNet::new(addr.parse().unwrap(), prefix).unwrap()
}

fn asked() -> ShareOn {
    ShareOn {
        mtu: VPN_MTU,
        rules: ExitRules {
            v4_pool: Some(net("10.91.7.0", 24)),
            v6_prefix: None,
            resolvers: vec!["9.9.9.9".parse().unwrap()],
            block_private_destinations: true,
            block_outgoing_mail: true,
            blocked_ports: vec![],
            new_connections_per_second: 50,
            new_connections_per_second_total: 200,
            tracked_connections: 1000,
            tracked_connections_total: 4000,
            masquerade_ports: MasqueradePorts::Any,
        },
        own: vec![net("203.0.113.7", 32)],
    }
}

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

/// One UDP datagram of a borrower; no checksum of its own, as IPv4 allows.
fn udp(from: Ipv4Addr, to: Ipv4Addr) -> Vec<u8> {
    let mut p = vec![0x45, 0, 0, 32, 0, 0, 0, 0, 64, 17, 0, 0];
    p.extend(from.octets());
    p.extend(to.octets());
    let check = sum(&p);
    p[10..12].copy_from_slice(&check.to_be_bytes());
    p.extend(40_000u16.to_be_bytes());
    p.extend(PORT.to_be_bytes());
    p.extend([0, 12, 0, 0]);
    p.extend(b"ping");
    p
}

/// Whether an answer from `to` comes back out of the device within a second.
fn reaches(device: &mut std::fs::File, from: &str, to: &str) -> bool {
    let to: Ipv4Addr = to.parse().unwrap();
    device.write_all(&udp(from.parse().unwrap(), to)).unwrap();
    let until = Instant::now() + Duration::from_secs(1);
    let mut buf = [0u8; 2048];
    while Instant::now() < until {
        match device.read(&mut buf) {
            Ok(n) if n >= 28 && buf[9] == 17 && buf[12..16] == to.octets() => return true,
            _ => std::thread::sleep(Duration::from_millis(10)),
        }
    }
    false
}

#[test]
#[ignore]
fn child() {
    let Ok(role) = std::env::var("CVH_ROLE") else {
        return;
    };
    let dir = std::path::Path::new(JOURNAL);
    let mut lender = Lender::start(LinuxShare::new().unwrap(), ShareFile::open(dir).unwrap());
    if role == "recover" {
        println!("CVH CLEAN");
        return;
    }
    let os = LinuxOs::new(Some(AGENT_GROUP)).unwrap();
    let mut engine = Engine::new(os, FileJournal::open(dir).unwrap());
    let client = ClientHas::default();
    let (mut device, mut tunnel) = (None, None);
    println!("CVH READY");
    for line in std::io::stdin().lock().lines() {
        let line = line.unwrap();
        let words: Vec<&str> = line.split(' ').collect();
        let said = match words[..] {
            ["share"] => {
                let opened = lender.on(asked(), &client).ok().expect("lends");
                let file = std::fs::File::from(opened.handover);
                let nonblocking = nix::fcntl::OFlag::O_NONBLOCK;
                nix::fcntl::fcntl(&file, nix::fcntl::FcntlArg::F_SETFL(nonblocking)).unwrap();
                device = Some(file);
                "SHARED".into()
            }
            ["unshare"] => format!("UNSHARED {}", lender.off()),
            ["use"] => {
                tunnel = Some(engine.apply(plan(OnAgentGone::Hold)).expect("applies"));
                "USED".into()
            }
            ["unuse"] => {
                engine.stop().unwrap();
                tunnel = None;
                "UNUSED".into()
            }
            ["tick"] => format!("{:?}", lender.tick(&client)),
            ["reach", from, to] => reaches(device.as_mut().unwrap(), from, to).to_string(),
            _ => panic!("{line}"),
        };
        println!("CVH {said}");
    }
    drop(tunnel);
}

/// The network's side answers on its LAN address, on one that stands for the internet, on the
/// router's public one and at the metadata address.
fn world() -> Running {
    setup();
    for addr in [OUTSIDE, "203.0.113.7", "169.254.169.254", "100.64.0.9"] {
        sh(&format!("ip netns exec {NET} ip addr add {addr}/32 dev vn"));
    }
    let py = format!("import socket\ns=socket.socket(socket.AF_INET,socket.SOCK_DGRAM)\ns.setsockopt(0,8,1)\ns.bind(('',{PORT}))\nwhile True:\n d,c,_,a=s.recvmsg(99,99)\n s.sendmsg([d],[(0,8,b'\\0'*4+c[0][2][4:8]+b'\\0'*4)],0,a)\n");
    let echo = std::process::Command::new("ip")
        .args(["netns", "exec", NET, "python3", "-c", &py])
        .spawn()
        .unwrap();
    std::thread::sleep(Duration::from_millis(700));
    Running(echo)
}

fn state() -> String {
    let c = format!("ip netns exec {CLIENT}");
    snapshot()
        + &sh(&format!("{c} ip rule; {c} ip route show table all | grep -v fe80; {c} sysctl net.ipv4.conf.vc.forwarding net.ipv4.conf.vc.rp_filter net.ipv4.ip_forward net.ipv6.conf.all.forwarding"))
}

#[test]
#[ignore]
fn a_borrower_reaches_the_internet_and_nothing_of_the_lender_also_beside_a_full_tunnel() {
    let _echo = world();
    let before = state();
    let mut c = spawn("lend", OnAgentGone::Hold);
    assert_eq!(c.line(), "READY");
    let ask = |c: &mut common::child::ChildProc, what: &str| {
        c.say(what);
        c.line()
    };
    let borrower = |to: &str| format!("reach 10.91.7.2 {to}");
    assert_eq!(ask(&mut c, "share"), "SHARED");
    for tunnel in ["", "use", "unuse"] {
        if !tunnel.is_empty() {
            c.say(tunnel);
            let _ = c.line();
        }
        assert_eq!(ask(&mut c, &borrower(OUTSIDE)), "true", "after {tunnel:?}");
        // The LAN, the router outside, metadata, a carrier's range, the lender on both its
        // addresses, another borrower.
        for closed in [
            "10.200.0.1",
            "203.0.113.7",
            "169.254.169.254",
            "100.64.0.9",
            "10.200.0.2",
            "10.91.7.1",
            "10.91.7.3",
        ] {
            assert_eq!(
                ask(&mut c, &borrower(closed)),
                "false",
                "{closed} {tunnel:?}"
            );
        }
        let spoofed = format!("reach 10.200.0.2 {OUTSIDE}");
        assert_eq!(ask(&mut c, &spoofed), "false", "another source {tunnel:?}");
        let (leak, carrier) = canary();
        match tunnel {
            "use" => assert_eq!((leak, carrier), (0, 1), "the machine's own stays blocked"),
            _ => assert!(
                leak > 0,
                "the watch sees the machine's own without its tunnel"
            ),
        }
        assert_eq!(ask(&mut c, "tick"), "None");
    }
    // The exit goes while the tunnel stays.
    assert_eq!(ask(&mut c, "use"), "USED");
    assert_eq!(ask(&mut c, "unshare"), "UNSHARED true");
    assert_eq!(canary(), (0, 1), "the block outlives the exit");
    assert_eq!(ask(&mut c, "unuse"), "UNUSED");
    assert_eq!(state(), before);
    drop(c);
    teardown();
}

#[test]
#[ignore]
fn a_network_joined_later_is_closed_too_and_a_killed_helper_leaves_nothing() {
    let _echo = world();
    let before = state();
    let mut c = spawn("lend", OnAgentGone::Hold);
    assert_eq!(c.line(), "READY");
    c.say("share");
    assert_eq!(c.line(), "SHARED");
    sh(&format!(
        "ip netns exec {CLIENT} ip route add 198.51.100.0/24 dev vc"
    ));
    c.say("tick");
    assert_eq!(c.line(), "None");
    c.say(&format!("reach 10.91.7.2 {OUTSIDE}"));
    assert_eq!(c.line(), "false", "a public network directly attached");
    sh(&format!(
        "ip netns exec {CLIENT} ip route del 198.51.100.0/24 dev vc"
    ));
    drop(c);
    let mut r = spawn("recover", OnAgentGone::Hold);
    assert_eq!(r.line(), "CLEAN");
    r.wait();
    assert_eq!(state(), before);
    teardown();
}
