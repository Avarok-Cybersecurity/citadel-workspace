//! Sockets as any program makes them, and whether each reaches an echo.

use std::os::fd::{AsRawFd, OwnedFd};

use nix::sys::socket::sockopt::{BindToDevice, ReceiveTimeout, SendTimeout};
use nix::sys::socket::{
    connect, getsockopt, recv, send, setsockopt, socket, AddressFamily, MsgFlags, SockFlag,
    SockType, SockaddrStorage,
};
use nix::sys::time::TimeVal;

pub fn fresh(to: &str, kind: SockType) -> std::io::Result<OwnedFd> {
    let family = match to.starts_with('[') {
        true => AddressFamily::Inet6,
        false => AddressFamily::Inet,
    };
    let s = socket(family, kind, SockFlag::SOCK_CLOEXEC, None)?;
    setsockopt(&s, SendTimeout, &TimeVal::new(2, 0))?;
    setsockopt(&s, ReceiveTimeout, &TimeVal::new(2, 0))?;
    Ok(s)
}

pub fn reach(s: &OwnedFd, to: &str) -> bool {
    let to: std::net::SocketAddr = to.parse().unwrap();
    connect(s.as_raw_fd(), &SockaddrStorage::from(to)).is_ok() && says(s)
}

/// Whether what it sends comes back.
pub fn says(s: &OwnedFd) -> bool {
    let mut back = [0u8; 8];
    send(s.as_raw_fd(), b"hello", MsgFlags::MSG_NOSIGNAL).is_ok()
        && matches!(recv(s.as_raw_fd(), &mut back, MsgFlags::empty()), Ok(5))
}

/// The device it is bound to.
pub fn link_of(s: &OwnedFd) -> String {
    let link = getsockopt(s, BindToDevice).unwrap();
    link.to_string_lossy().trim_end_matches('\0').to_owned()
}

pub fn ordinary(to: &str, link: Option<&str>) -> bool {
    let s = fresh(to, SockType::Stream).unwrap();
    if let Some(link) = link {
        setsockopt(&s, BindToDevice, &link.into()).unwrap();
    }
    reach(&s, to)
}
