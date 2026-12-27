//! What a socket holds, without reading from it: whether the other end is still there, and whether
//! it said something that waits.

use nix::poll::{poll, PollFd, PollFlags, PollTimeout};
use nix::sys::socket::{recv, MsgFlags};
use std::os::fd::{AsFd, AsRawFd};
use std::os::unix::net::UnixStream;

pub(crate) fn is_open(socket: &impl AsFd) -> bool {
    // macOS looks for the end only where it is asked to; elsewhere it is always said.
    let mut fds = [PollFd::new(socket.as_fd(), PollFlags::POLLHUP)];
    let gone = PollFlags::POLLHUP | PollFlags::POLLERR | PollFlags::POLLNVAL;
    match poll(&mut fds, PollTimeout::ZERO) {
        Ok(_) => !fds[0].revents().is_some_and(|said| said.intersects(gone)),
        // Not looked at: the next look, or the next call, says.
        Err(_) => true,
    }
}

/// Whether bytes wait to be read; the end alone is none.
pub(crate) fn has_words(socket: &UnixStream) -> bool {
    let look = MsgFlags::MSG_PEEK | MsgFlags::MSG_DONTWAIT;
    recv(socket.as_raw_fd(), &mut [0u8; 1], look).is_ok_and(|n| n > 0)
}
