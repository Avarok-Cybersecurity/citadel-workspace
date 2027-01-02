//! The sockets this process has open, and the kernel's number for each.

use std::io;
use std::os::fd::{AsRawFd, BorrowedFd, FromRawFd, OwnedFd, RawFd};

use nix::fcntl::{fcntl, FcntlArg};

/// `SO_COOKIE` (Linux 4.12).
#[allow(unsafe_code)]
pub(super) fn cookie(socket: BorrowedFd<'_>) -> Option<u64> {
    let mut cookie = 0u64;
    let mut len = size_of::<u64>() as nix::libc::socklen_t;
    // SAFETY: the kernel writes at most `len` bytes, the size of `cookie`, and both outlive it.
    let done = unsafe {
        nix::libc::getsockopt(
            socket.as_raw_fd(),
            nix::libc::SOL_SOCKET,
            nix::libc::SO_COOKIE,
            (&raw mut cookie).cast(),
            &mut len,
        )
    };
    (done == 0).then_some(cookie)
}

/// A descriptor of its own for each socket this process has open: the number may meanwhile be
/// closed and given to another file.
pub(super) fn open_sockets() -> io::Result<Vec<OwnedFd>> {
    let mut found = Vec::new();
    for entry in std::fs::read_dir("/proc/self/fd")? {
        let entry = entry?;
        let is_socket = std::fs::read_link(entry.path())
            .is_ok_and(|to| to.to_string_lossy().starts_with("socket:"));
        let Some(number) = entry.file_name().to_str().and_then(|n| n.parse().ok()) else {
            continue;
        };
        if let (true, Some(own)) = (is_socket, duplicate(number)) {
            found.push(own);
        }
    }
    Ok(found)
}

#[allow(unsafe_code)]
fn duplicate(number: RawFd) -> Option<OwnedFd> {
    // SAFETY: borrowed for one call, which only reads the descriptor table: a number that has
    // been closed since makes it fail.
    let theirs = unsafe { BorrowedFd::borrow_raw(number) };
    let new = fcntl(theirs, FcntlArg::F_DUPFD_CLOEXEC(3)).ok()?;
    // SAFETY: the kernel just made `new` for this call, and nothing else has it.
    Some(unsafe { OwnedFd::from_raw_fd(new) })
}
