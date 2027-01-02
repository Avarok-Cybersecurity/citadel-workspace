//! This computer's line, lent: what the lending tests share. One process, the `child` test, is the
//! lender's helper and its agent in one, inside the client's namespace; the borrower's packets are
//! written to the device it was handed, as the agent writes them.

use std::io::{BufRead, Write};
use std::time::Duration;

use citadel_vpn::{ExitRules, IpNet, MasqueradePorts, OnAgentGone, VPN_MTU};
use citadel_vpn_helper::core::share::ClientHas;
use citadel_vpn_helper::engine::Engine;
use citadel_vpn_helper::lender::Lender;
use citadel_vpn_helper::os::journal_file::{FileJournal, ShareFile};
use citadel_vpn_helper::os::linux::LinuxOs;
use citadel_vpn_helper::os::linux_share::LinuxShare;
use citadel_vpn_helper_client::share::ShareOn;

use super::borrower::*;
use super::child::ChildProc;
use super::killing::budget;
use super::killing_share::KillingShare;
use super::*;

/// An address that stands for the internet.
pub const OUTSIDE: &str = "198.51.100.7";
pub fn net(addr: &str, prefix: u8) -> IpNet {
    IpNet::new(addr.parse().unwrap(), prefix).unwrap()
}

pub fn asked() -> ShareOn {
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

/// What the `child` test of a lending test does, by its role.
pub fn child(role: &str) {
    let dir = std::path::Path::new(JOURNAL);
    let machine = || LinuxShare::new().unwrap();
    let store = || ShareFile::open(dir).unwrap();
    let client = ClientHas::default();
    if let Some(k) = role.strip_prefix("kill:") {
        // Dies at the k-th change or write of the file, on the way up or down.
        let budget = budget(k.parse().unwrap());
        let on = KillingShare::new(machine(), budget.clone());
        let mut lender = Lender::start(on, KillingShare::new(store(), budget));
        let opened = lender.on(asked(), &client).expect("lends");
        assert!(lender.off());
        drop(opened);
        println!("CVH DONE");
        return;
    }
    let mut lender = Lender::start(machine(), store());
    if role == "recover" {
        println!("CVH CLEAN");
        return;
    }
    let os = LinuxOs::new(Some(AGENT_GROUP)).unwrap();
    let mut engine = Engine::new(os, FileJournal::open(dir).unwrap());
    if role == "off" {
        engine.recover().unwrap();
        engine.stop().unwrap();
        println!("CVH CLEAN");
        return;
    }
    let (mut device, mut tunnel) = (None, None);
    println!("CVH READY");
    for line in std::io::stdin().lock().lines() {
        let line = line.unwrap();
        let words: Vec<&str> = line.split(' ').collect();
        let said = match words[..] {
            ["share"] => {
                let opened = lender.on(asked(), &client).expect("lends");
                device = Some(file(opened.handover));
                "SHARED".into()
            }
            ["can"] => format!("{:?}", lender.can(&client)),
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
            ["open", to, port] => {
                opens(device.as_mut().unwrap(), to, port.parse().unwrap()).to_string()
            }
            ["v6"] => {
                device.as_mut().unwrap().write_all(&v6()).unwrap();
                "SENT".into()
            }
            ["hears", from] => {
                let from = of(from.parse().unwrap(), 17);
                println!("CVH HEARING");
                comes(device.as_mut().unwrap(), None, from).to_string()
            }
            _ => panic!("{line}"),
        };
        println!("CVH {said}");
    }
    drop(tunnel);
}

/// Says `what` to a `lend` child; its answer.
pub fn ask(c: &mut ChildProc, what: &str) -> String {
    c.say(what);
    c.line()
}

/// Whether the borrower reaches `to`.
pub fn reach(c: &mut ChildProc, to: &str) -> bool {
    ask(c, &format!("reach {BORROWER} {to}")) == "true"
}

/// The network's side answers, by UDP and by TCP, on its LAN address, on one that stands for the
/// internet, on the router's public one, at a carrier's and at the metadata address. Neither side
/// forwards, whatever the runner does, and the lender checks the reverse path strictly.
pub fn world() -> Running {
    setup();
    sh(&format!("ip netns exec {CLIENT} sysctl -qw net.ipv4.ip_forward=0 net.ipv4.conf.all.rp_filter=1 net.ipv4.conf.vc.rp_filter=1"));
    sh(&format!("ip netns exec {NET} sysctl -qw net.ipv4.ip_forward=0 net.ipv4.conf.all.rp_filter=0 net.ipv4.conf.vn.rp_filter=0"));
    for addr in [OUTSIDE, "203.0.113.7", "169.254.169.254", "100.64.0.9"] {
        sh(&format!("ip netns exec {NET} ip addr add {addr}/32 dev vn"));
    }
    let py = format!("import socket\nl=[socket.create_server(('',p)) for p in ({PORT},25)]\ns=socket.socket(socket.AF_INET,socket.SOCK_DGRAM)\ns.setsockopt(0,8,1)\ns.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1)\ns.bind(('',{PORT}))\nwhile True:\n d,c,_,a=s.recvmsg(99,99)\n s.sendmsg([d],[(0,8,b'\\0'*4+c[0][2][4:8]+b'\\0'*4)],0,a)\n");
    let echo = Command::new("ip")
        .args(["netns", "exec", NET, "python3", "-c", &py])
        .spawn()
        .unwrap();
    std::thread::sleep(Duration::from_millis(700));
    Running(echo)
}

/// Everything an exit may change on the lender's machine.
pub fn state() -> String {
    let c = format!("ip netns exec {CLIENT}");
    snapshot()
        + &sh(&format!("{c} ip rule; {c} ip route show table all | grep -v fe80; {c} sysctl net.ipv4.conf.vc.forwarding net.ipv4.conf.vc.rp_filter net.ipv4.ip_forward net.ipv6.conf.all.forwarding"))
}
