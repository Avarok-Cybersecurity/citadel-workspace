//! The helper and the agent of the local-network tests, in one process in the client's namespace.

use std::io::{BufRead, Read};
use std::os::fd::{AsFd, OwnedFd};
use std::path::Path;
use std::time::Duration;

use citadel_vpn::OnAgentGone;
use citadel_vpn_helper::engine::Engine;
use citadel_vpn_helper::os::journal_file::FileJournal;
use citadel_vpn_helper::os::linux::LinuxOs;
use citadel_vpn_helper::os::watch::Watch;
use nix::poll::{poll, PollFd, PollFlags, PollTimeout};

use super::*;

const NOW: u64 = 1_000;

/// Reads the tunnel, as the agent does, for a packet to `to`; a quarter second with none is none.
fn tunnel_carried(tun: &mut std::fs::File, to: std::net::IpAddr) -> bool {
    let mut buf = [0u8; 2048];
    loop {
        let mut fds = [PollFd::new(tun.as_fd(), PollFlags::POLLIN)];
        if poll(&mut fds, PollTimeout::from(250u16)).unwrap() == 0 {
            return false;
        }
        let Ok(n) = tun.read(&mut buf) else { continue };
        let packet = &buf[..n];
        let found = match to {
            std::net::IpAddr::V4(a) => packet.get(16..20) == Some(&a.octets()[..]),
            std::net::IpAddr::V6(a) => packet.get(24..40) == Some(&a.octets()[..]),
        };
        if found {
            return true;
        }
    }
}

/// The helper and its agent, driven by the parent line by line.
pub fn drive() {
    let mut e = Engine::new(
        LinuxOs::new(Some(AGENT_GROUP)).unwrap(),
        FileJournal::open(Path::new(JOURNAL)).unwrap(),
    );
    let ask = |local: bool| {
        let mut a = plan(OnAgentGone::Hold);
        a.plan = a.plan.with_local_network(local);
        a
    };
    let watch = Watch::new().unwrap();
    let up = e.apply(ask(true)).expect("applies");
    let mut tun = Some(std::fs::File::from(up.handover as OwnedFd));
    println!("CVH UP");
    for line in std::io::stdin().lock().lines() {
        let line = line.unwrap();
        let said = match line.split_once(' ').unwrap_or((&line, "")) {
            ("carried", to) => {
                let to = to.parse().unwrap();
                format!("{}", tunnel_carried(tun.as_mut().unwrap(), to))
            }
            ("settle", _) => {
                std::thread::sleep(Duration::from_millis(100));
                watch.changed().unwrap();
                "SETTLED".into()
            }
            ("told", _) => {
                std::thread::sleep(Duration::from_millis(200));
                format!("{}", watch.changed().unwrap())
            }
            ("follow", _) => {
                e.follow_network().unwrap();
                "FOLLOWED".into()
            }
            ("local", on) => {
                e.apply(ask(on == "on")).expect("switches");
                "SWITCHED".into()
            }
            ("gone", _) => {
                tun = None;
                e.agent_gone(NOW).unwrap();
                "HELD".into()
            }
            ("stop", _) => {
                tun = None;
                e.stop().unwrap();
                "CLEAN".into()
            }
            other => panic!("{other:?}"),
        };
        println!("CVH {said}");
    }
}
