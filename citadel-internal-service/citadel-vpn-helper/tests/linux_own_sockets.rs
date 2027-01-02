//! The agent's own sockets under a tunnel that carries everything (06 §6.4), on a real Linux as
//! root: they reach the network by its own link, whenever they were made, and nobody else's do.
//! One process is the helper and its agent, so the two are held to each other: the group the
//! firewall lets out is the one the agent's sockets are made in.
#![cfg(target_os = "linux")]

mod common;
#[path = "common/reach.rs"]
mod reach;

use std::io::{self, BufRead, BufReader};
use std::os::fd::{AsFd, OwnedFd};
use std::process::{Command, Stdio};

use citadel_vpn::OnAgentGone;
use citadel_vpn_helper::engine::Engine;
use citadel_vpn_helper::os::journal_file::FileJournal;
use citadel_vpn_helper::os::linux::LinuxOs;
use citadel_vpn_helper_client::own_sockets::{OwnSockets, Way};
use nix::errno::Errno;
use nix::sys::socket::SockType;
use nix::unistd::{setresgid, Gid};

use common::*;
use reach::*;

const TCP: &str = "10.200.0.99:7000";
const TCP6: &str = "[fd20::99]:7000";
/// Past the gateway, where the tunnel's routes reach: what is on the link itself has a route of the
/// link's own, and no tunnel's takes it.
const BEYOND: &str = "203.0.113.9:7000";
const UDP: &str = "10.200.0.99:7001";
/// Where the leak rules stop everyone's names: the agent looks its own servers up itself.
const DNS: &str = "10.200.0.99:53";

/// What the sockets are for: the first two change their way in the middle.
#[derive(Clone, Copy, PartialEq, Eq)]
enum For {
    Friend,
    Server,
    App,
}

fn first(what: &For) -> Way {
    match what {
        For::Friend | For::Server => Way::Outside,
        For::App => Way::Through,
    }
}

/// Only the tunnel's server stays outside.
fn then(what: &For) -> Way {
    match what {
        For::Server => Way::Outside,
        For::Friend | For::App => Way::Through,
    }
}

type Sockets = OwnSockets<For>;

fn try_make(
    sockets: &Sockets,
    what: For,
    way: Way,
    to: &str,
    kind: SockType,
) -> io::Result<OwnedFd> {
    let mut made = None;
    sockets
        .making(way, || made = Some(fresh(to, kind)))
        .unwrap();
    let made = made.unwrap().unwrap();
    sockets.made(made.as_fd(), what, way, || way)?;
    Ok(made)
}

fn make(sockets: &Sockets, what: For, way: Way, to: &str, kind: SockType) -> OwnedFd {
    try_make(sockets, what, way, to, kind).unwrap()
}

fn own(sockets: &Sockets, to: &str, kind: SockType) -> bool {
    reach(&make(sockets, For::Server, Way::Outside, to, kind), to)
}

/// One that goes through the tunnel, which ends at nobody here. While the tunnel's device is gone
/// it is refused, and so goes nowhere.
fn through(sockets: &Sockets, to: &str, kind: SockType) -> bool {
    match try_make(sockets, For::App, Way::Through, to, kind) {
        Ok(made) => reach(&made, to),
        Err(e) => {
            assert_eq!(e.raw_os_error(), Some(Errno::ENODEV as i32), "{e}");
            false
        }
    }
}

/// Everything the agent needs, and what no other program may have.
fn as_it_must_be(own_sockets: &Sockets, when: &str) {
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
    for (to, kind) in [(TCP, Stream), (BEYOND, Stream), (UDP, Datagram)] {
        assert!(!through(own_sockets, to, kind), "{when}: through, to {to}");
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

    let sockets = Sockets::default();
    let early = |what, to: &str, kind| {
        let s = make(&sockets, what, first(&what), to, kind);
        assert!(reach(&s, to), "before the tunnel: {to}");
        s
    };
    let of = |what| {
        [(TCP, SockType::Stream), (UDP, SockType::Datagram)].map(|(to, kind)| early(what, to, kind))
    };
    let (open, friend, app) = (of(For::Server), of(For::Friend), of(For::App));
    assert!(ordinary(TCP, None), "the network answers everyone");
    // What was open and is closed is not in the way.
    drop(early(For::Server, TCP6, SockType::Stream));

    let mut helper = Engine::new(
        LinuxOs::new(Some(AGENT_GROUP)).unwrap(),
        FileJournal::open(std::path::Path::new(JOURNAL)).unwrap(),
    );
    // The control: the tunnel takes a socket that is only in the group.
    let never_told = Sockets::default();
    let failures = sockets.turn_on(first).unwrap();
    assert!(failures.is_empty(), "{failures:?}");
    assert!(
        !app.iter().any(says),
        "made before the tunnel, it is made again"
    );
    let soon = fresh(TCP, SockType::Stream).unwrap();
    let refused = sockets.made(soon.as_fd(), For::App, Way::Through, || Way::Through);
    assert!(refused.is_err(), "its routes may not be there yet");
    let up = helper.apply(plan(OnAgentGone::Hold)).unwrap();
    sockets.is_up(&up.device);
    assert!(!own(&never_told, BEYOND, SockType::Stream), "the control");
    as_it_must_be(&sockets, "up");
    assert!(
        reach(&fresh(&near, SockType::Stream).unwrap(), &near),
        "this computer"
    );
    assert!(open.iter().all(says), "what was open goes on");
    assert!(
        friend.iter().all(says),
        "a friend's too, as long as it is outside"
    );
    let inside = make(&sockets, For::App, Way::Through, BEYOND, SockType::Datagram);
    assert_eq!(
        link_of(&inside),
        up.device,
        "the tunnel's own device has it"
    );

    sockets.ways_changed(then).unwrap();
    assert!(
        !friend.iter().any(says),
        "a friend's is cut once it goes through"
    );
    assert!(open.iter().all(says), "and nothing else is");
    let late = make(&sockets, For::Friend, Way::Through, UDP, SockType::Datagram);
    assert_eq!(link_of(&late), up.device);
    let stale = fresh(UDP, SockType::Datagram).unwrap();
    let stale = sockets.made(stale.as_fd(), For::Friend, Way::Outside, || Way::Through);
    assert!(stale.is_err(), "made for the way it went before");

    drop(up);
    helper.agent_gone().unwrap();
    as_it_must_be(&sockets, "blocked");
    assert!(open.iter().all(says), "and while blocked");

    helper.stop().unwrap();
    sockets.turn_off(then).unwrap();
    assert!(ordinary(TCP, None), "put back");
    assert!(own(&sockets, TCP, SockType::Stream));
    assert!(
        through(&sockets, TCP, SockType::Stream),
        "the network again"
    );
    assert!(open.iter().all(says), "and after it");
    println!("CVH DONE");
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
