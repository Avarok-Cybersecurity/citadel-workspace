//! Which device a socket is bound to, and a socket's end.

use std::io;
use std::os::fd::{AsRawFd, BorrowedFd};

use nix::errno::Errno;
use nix::sys::socket::sockopt::{BindToDevice, Ipv6V6Only};
use nix::sys::socket::{
    getsockname, getsockopt, setsockopt, shutdown, AddressFamily, Shutdown, SockaddrLike,
    SockaddrStorage,
};

use super::links;

/// Ends what goes over `socket`, for its owner to notice, and leaves it no way off this computer.
pub(super) fn cut(socket: BorrowedFd<'_>) -> io::Result<()> {
    // A UDP socket that is connected to nobody is shut too, although this answers `ENOTCONN`.
    let _not_connected = shutdown(socket.as_raw_fd(), Shutdown::Both);
    match bound(socket)? {
        true => Ok(()),
        false => bind_to(socket, "lo"),
    }
}

/// Whether `socket` is bound to a device, also to one that is gone: such a socket stays bound and
/// sends nothing, and the kernel, which has no name for the device, answers `ENODEV`.
fn bound(socket: BorrowedFd<'_>) -> io::Result<bool> {
    match getsockopt(&socket, BindToDevice) {
        Ok(device) => Ok(!device.is_empty()),
        Err(Errno::ENODEV) => Ok(true),
        Err(e) => Err(e.into()),
    }
}

pub(super) fn bind_to(socket: BorrowedFd<'_>, device: &str) -> io::Result<()> {
    setsockopt(&socket, BindToDevice, &device.to_owned().into())?;
    Ok(())
}

/// Binds `socket` to the link its family's default route names; one that is bound already is left.
pub(super) fn place(socket: BorrowedFd<'_>) -> io::Result<()> {
    let at: SockaddrStorage = getsockname(socket.as_raw_fd())?;
    let v4 = at.family() == Some(AddressFamily::Inet);
    if loopback(&at) || bound(socket)? {
        return Ok(());
    }
    let read = |path| std::fs::read_to_string(path).unwrap_or_default();
    let (four, six) = (read("/proc/net/route"), read("/proc/net/ipv6_route"));
    let link = if v4 {
        links::default_v4(&four)
    } else if getsockopt(&socket, Ipv6V6Only)? {
        links::default_v6(&six)
    } else {
        links::default_v6(&six).or_else(|| links::default_v4(&four))
    };
    let link = link.ok_or_else(|| io::Error::from(io::ErrorKind::NetworkUnreachable))?;
    bind_to(socket, link)
}

fn loopback(at: &SockaddrStorage) -> bool {
    let v4 = at.as_sockaddr_in().is_some_and(|a| a.ip().is_loopback());
    v4 || at
        .as_sockaddr_in6()
        .is_some_and(|a| a.ip().to_canonical().is_loopback())
}
