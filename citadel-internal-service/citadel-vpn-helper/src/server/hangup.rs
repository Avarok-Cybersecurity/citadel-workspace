//! Whether the agent's connection has already ended, asked without waiting. A caller that closes
//! and connects again at once (a status probe, then the tunnel's own connection) arrives while
//! its first connection's end is still unread: that is not a second agent.

use std::os::fd::AsRawFd;
use std::os::unix::net::UnixStream;

use nix::errno::Errno;
use nix::sys::socket::{recv, MsgFlags};

/// True once the other end has closed (or the connection broke); false while it is open, with or
/// without unread bytes, which stay unread.
pub fn hung_up(sock: &UnixStream) -> bool {
    let mut byte = [0u8; 1];
    match recv(
        sock.as_raw_fd(),
        &mut byte,
        MsgFlags::MSG_PEEK | MsgFlags::MSG_DONTWAIT,
    ) {
        Ok(n) => n == 0,
        Err(Errno::EAGAIN | Errno::EINTR) => false,
        Err(_) => true,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    /// Ended as the agent's client ends it. A close alone waits for every copy of the descriptor,
    /// and a program being started holds one until it runs.
    #[test]
    fn a_connection_that_was_ended_has_hung_up_while_a_copy_of_it_is_open() {
        let (ours, theirs) = UnixStream::pair().unwrap();
        let _copy = theirs.try_clone().unwrap();
        theirs.shutdown(std::net::Shutdown::Both).unwrap();
        drop(theirs);
        assert!(hung_up(&ours));
    }

    #[test]
    fn an_open_connection_has_not_whether_or_not_it_has_said_anything() {
        let (ours, mut theirs) = UnixStream::pair().unwrap();
        assert!(!hung_up(&ours));
        theirs.write_all(b"frame").unwrap();
        assert!(!hung_up(&ours));
        ours.set_read_timeout(Some(std::time::Duration::from_secs(2)))
            .unwrap();
        let mut buf = [0u8; 5];
        std::io::Read::read_exact(&mut &ours, &mut buf).unwrap();
        assert_eq!(&buf, b"frame", "asking consumed nothing");
    }
}
