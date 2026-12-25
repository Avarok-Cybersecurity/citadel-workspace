//! The OS's own word that the network changed (06 §6.7): links, addresses or routes. A socket to
//! wait on beside the agent's; what changed is read afresh from the table, never from here, so a
//! message lost or misread costs only the wait until the next regular look.

use std::io;
use std::os::fd::{AsFd, AsRawFd, BorrowedFd, OwnedFd};

use nix::errno::Errno;
use nix::sys::socket::{recv, socket, AddressFamily, MsgFlags, SockType};

pub struct Watch(OwnedFd);

#[cfg(target_os = "linux")]
fn open() -> nix::Result<OwnedFd> {
    use nix::sys::socket::{bind, NetlinkAddr, SockFlag, SockProtocol};
    // RTMGRP_LINK, IPV4_IFADDR, IPV4_ROUTE, IPV6_IFADDR, IPV6_ROUTE (linux/rtnetlink.h).
    const GROUPS: u32 = 0x1 | 0x10 | 0x40 | 0x100 | 0x400;
    let fd = socket(
        AddressFamily::Netlink,
        SockType::Raw,
        SockFlag::SOCK_CLOEXEC,
        SockProtocol::NetlinkRoute,
    )?;
    bind(fd.as_raw_fd(), &NetlinkAddr::new(0, GROUPS))?;
    Ok(fd)
}

#[cfg(target_os = "macos")]
fn open() -> nix::Result<OwnedFd> {
    use nix::fcntl::{fcntl, FcntlArg, FdFlag};
    use nix::sys::socket::SockFlag;
    let fd = socket(AddressFamily::Route, SockType::Raw, SockFlag::empty(), None)?;
    fcntl(&fd, FcntlArg::F_SETFD(FdFlag::FD_CLOEXEC))?;
    Ok(fd)
}

/// macOS also tells of every failed lookup and every neighbour; only a route, an address or a
/// link that came, went or changed counts (net/route.h; the type is the header's fourth byte).
#[cfg(target_os = "macos")]
fn tells(message: &[u8]) -> bool {
    const ADD: u8 = 0x1;
    const DELETE: u8 = 0x2;
    const CHANGE: u8 = 0x3;
    const NEWADDR: u8 = 0xc;
    const DELADDR: u8 = 0xd;
    const IFINFO: u8 = 0xe;
    matches!(
        message.get(3),
        Some(&(ADD | DELETE | CHANGE | NEWADDR | DELADDR | IFINFO))
    )
}

#[cfg(target_os = "linux")]
fn tells(_message: &[u8]) -> bool {
    true
}

impl Watch {
    pub fn new() -> io::Result<Self> {
        Ok(Self(open()?))
    }

    /// Reads everything waiting. Whether any of it says the network changed; an overflow does.
    pub fn changed(&self) -> io::Result<bool> {
        let mut changed = false;
        let mut buf = [0u8; 8192];
        loop {
            match recv(self.0.as_raw_fd(), &mut buf, MsgFlags::MSG_DONTWAIT) {
                Ok(0) | Err(Errno::EAGAIN) => return Ok(changed),
                Ok(n) => changed |= tells(&buf[..n]),
                Err(Errno::EINTR) => {}
                Err(Errno::ENOBUFS) => changed = true,
                Err(e) => return Err(e.into()),
            }
        }
    }
}

impl AsFd for Watch {
    fn as_fd(&self) -> BorrowedFd<'_> {
        self.0.as_fd()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Listening needs no privilege; that a real change is told is the root CI job's.
    #[test]
    fn a_quiet_watch_answers_at_once() {
        let w = Watch::new().unwrap();
        w.changed().unwrap();
        w.changed().unwrap();
    }
}
