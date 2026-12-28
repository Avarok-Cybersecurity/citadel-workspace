//! The agent's own sockets under a tunnel that carries everything (06 §6.4), on a real Linux as
//! root: they reach the network by its own link, whenever they were made, and nobody else's do.
//! One process is the helper and its agent, so the two are held to each other: the group the
//! firewall lets out is the one the agent's sockets are made in.
#![cfg(target_os = "linux")]

mod common;

use std::io::{BufRead, BufReader};
use std::os::fd::{AsFd, AsRawFd, OwnedFd};
use std::process::{Command, Stdio};

use citadel_vpn::OnAgentGone;
use citadel_vpn_helper::engine::Engine;
use citadel_vpn_helper::os::journal_file::FileJournal;
use citadel_vpn_helper::os::linux::LinuxOs;
use citadel_vpn_helper_client::own_sockets::OwnSockets;
use nix::sys::socket::sockopt::{BindToDevice, ReceiveTimeout, SendTimeout};
use nix::sys::socket::{
    connect, recv, send, setsockopt, socket, AddressFamily, MsgFlags, SockFlag, SockType,
    SockaddrStorage,
};
use nix::sys::time::TimeVal;
use nix::unistd::{setresgid, Gid};

use common::*;

const TCP: &str = "10.200.0.99:7000";
const TCP6: &str = "[fd20::99]:7000";
/// Past the gateway, where the tunnel's routes reach: what is on the link itself has a route of the
/// link's own, and no tunnel's takes it.
const BEYOND: &str = "203.0.113.9:7000";
const UDP: &str = "10.200.0.99:7001";
/// Where the leak rules stop everyone's names: the agent looks its own servers up itself.
const DNS: &str = "10.200.0.99:53";

fn fresh(to: &str, kind: SockType) -> std::io::Result<OwnedFd> {
    let family = match to.starts_with('[') {
        true => AddressFamily::Inet6,
        false => AddressFamily::Inet,
    };
    let s = socket(family, kind, SockFlag::SOCK_CLOEXEC, None)?;
    setsockopt(&s, SendTimeout, &TimeVal::new(2, 0))?;
    setsockopt(&s, ReceiveTimeout, &TimeVal::new(2, 0))?;
    Ok(s)
}

fn reach(s: &OwnedFd, to: &str) -> bool {
    let to: std::net::SocketAddr = to.parse().unwrap();
    connect(s.as_raw_fd(), &SockaddrStorage::from(to)).is_ok() && says(s)
}

/// Whether what it sends comes back.
fn says(s: &OwnedFd) -> bool {
    let mut back = [0u8; 8];
    send(s.as_raw_fd(), b"hello", MsgFlags::MSG_NOSIGNAL).is_ok()
        && matches!(recv(s.as_raw_fd(), &mut back, MsgFlags::empty()), Ok(5))
}

fn make(sockets: &OwnSockets, near: bool, to: &str, kind: SockType) -> OwnedFd {
    let mut made = None;
    sockets.making(|| made = Some(fresh(to, kind))).unwrap();
    let made = made.unwrap().unwrap();
    sockets.made(made.as_fd(), near).unwrap();
    made
}

fn own(sockets: &OwnSockets, to: &str, kind: SockType) -> bool {
    let near = to.starts_with("127.");
    let made = make(sockets, near, to, kind);
    reach(&made, to)
}

fn ordinary(to: &str, link: Option<&str>) -> bool {
    let s = fresh(to, SockType::Stream).unwrap();
    if let Some(link) = link {
        setsockopt(&s, BindToDevice, &link.into()).unwrap();
    }
    reach(&s, to)
}

/// Everything the agent needs, and what no other program may have.
fn as_it_must_be(own_sockets: &OwnSockets, when: &str) {
    use SockType::{Datagram, Stream};
    for (to, kind) in [
        (TCP, Stream),
        (BEYOND, Stream),
        (TCP6, Stream),
        (UDP, Datagram),
        (DNS, Datagram),
    ] {
        assert!(own(own_sockets, to, kind), "{when}: its own to {to}");
    }
    assert!(!ordinary(TCP, None), "{when}: another program's");
    assert!(!ordinary(TCP, Some("vc")), "{when}: bound to the link");
    assert!(!ordinary(TCP6, Some("vc")), "{when}: bound, by IPv6");
}

/// The helper and its agent, in the client's namespace.
#[test]
#[ignore]
fn child() {
    if std::env::var("CVH_ROLE").is_err() {
        return;
    }
    let root = Gid::from_raw(0);
    setresgid(root, root, Gid::from_raw(AGENT_GROUP)).unwrap();
    let here = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    std::thread::spawn({
        let here = here.try_clone().unwrap();
        move || {
            for mut near in here.incoming().map(Result::unwrap) {
                let mut back = near.try_clone().unwrap();
                std::thread::spawn(move || std::io::copy(&mut near, &mut back));
            }
        }
    });
    let near = here.local_addr().unwrap().to_string();

    let sockets = OwnSockets::default();
    let early = |to: &str, kind| {
        let s = make(&sockets, false, to, kind);
        assert!(reach(&s, to), "before the tunnel: {to}");
        s
    };
    let open = [early(TCP, SockType::Stream), early(UDP, SockType::Datagram)];
    assert!(ordinary(TCP, None), "the network answers everyone");
    // What was open and is closed is not in the way.
    drop(early(TCP6, SockType::Stream));

    let mut helper = Engine::new(
        LinuxOs::new(Some(AGENT_GROUP)).unwrap(),
        FileJournal::open(std::path::Path::new(JOURNAL)).unwrap(),
    );
    // The control: the tunnel takes a socket that is only in the group.
    let never_told = OwnSockets::default();
    let failures = sockets.turn_on().unwrap();
    assert!(failures.is_empty(), "{failures:?}");
    let up = helper.apply(plan(OnAgentGone::Hold)).unwrap();
    assert!(!own(&never_told, BEYOND, SockType::Stream), "the control");
    as_it_must_be(&sockets, "up");
    assert!(own(&sockets, &near, SockType::Stream), "this computer");
    assert!(open.iter().all(says), "what was open goes on");

    drop(up);
    helper.agent_gone(now()).unwrap();
    as_it_must_be(&sockets, "blocked");
    assert!(open.iter().all(says), "and while blocked");

    helper.stop().unwrap();
    sockets.turn_off();
    assert!(ordinary(TCP, None), "put back");
    assert!(own(&sockets, TCP, SockType::Stream));
    assert!(open.iter().all(says), "and after it");
    println!("CVH DONE");
}

fn now() -> u64 {
    let since = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH);
    since.unwrap().as_secs()
}

#[test]
#[ignore]
fn the_agents_own_connections_stay_outside_its_tunnel_and_nobody_elses_do() {
    setup();
    sh(&format!(
        "ip netns exec {NET} ip addr add 203.0.113.9/32 dev vn"
    ));
    let echo = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/common/echo.py");
    let mut echo = Running(
        Command::new("ip")
            .args(["netns", "exec", NET, "python3", echo])
            .args(["tcp:7000", "udp:7001", "udp:53"])
            .stdout(Stdio::piped())
            .spawn()
            .unwrap(),
    );
    let mut up = String::new();
    let said = echo.0.stdout.take().unwrap();
    BufReader::new(said).read_line(&mut up).unwrap();
    assert_eq!(up.trim(), "up");
    let mut both = child::spawn("both", OnAgentGone::Hold);
    assert_eq!(both.line(), "DONE");
    both.wait();
    drop(echo);
    teardown();
}
