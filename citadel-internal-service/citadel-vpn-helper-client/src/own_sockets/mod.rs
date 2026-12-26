//! The agent's own sockets: the ones that carry Citadel, the tunnel's own packets among them
//! (06 §6.4). They are made in the agent's reserved group, which is how the helper's firewall
//! knows them, and while a tunnel is on each is bound to the link the machine's default route
//! names, so no route of the tunnel's takes it.
//!
//! Linux binds an unbound socket without privilege since 5.7, and only once: a socket whose
//! link went is replaced, as after any change of network.

pub mod kernel;
pub mod links;

use std::collections::HashSet;
use std::io;
use std::os::fd::{AsFd, AsRawFd, BorrowedFd, FromRawFd, OwnedFd, RawFd};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard, PoisonError};

use nix::fcntl::{fcntl, FcntlArg};
use nix::sys::socket::sockopt::{BindToDevice, Ipv6V6Only};
use nix::sys::socket::{
    getsockname, getsockopt, setsockopt, AddressFamily, SockaddrLike, SockaddrStorage,
};

use crate::agent_group::holding;

/// This process's own sockets, and whether a tunnel is on.
#[derive(Default)]
pub struct OwnSockets {
    on: AtomicBool,
    /// The kernel's number for each, which no later socket ever gets.
    made: Mutex<HashSet<u64>>,
}

/// Past this many, the ones that are closed are forgotten.
const SWEEP_AT: usize = 512;

impl OwnSockets {
    pub fn is_on(&self) -> bool {
        self.on.load(Ordering::SeqCst)
    }

    /// Runs `make`, which makes a socket of the agent's own.
    pub fn making(&self, make: impl FnOnce()) -> io::Result<()> {
        holding(make)
    }

    /// That socket, before anything is sent on it. `near`: it is for this computer alone, and no
    /// link carries that.
    pub fn made(&self, socket: BorrowedFd<'_>, near: bool) -> io::Result<()> {
        if near {
            return Ok(());
        }
        let mut made = self.list();
        if made.len() >= SWEEP_AT {
            let open: HashSet<u64> = open_sockets()?
                .iter()
                .filter_map(|s| cookie(s.as_fd()))
                .collect();
            made.retain(|c| open.contains(c));
        }
        made.insert(cookie(socket).ok_or_else(io::Error::last_os_error)?);
        // Under the lock: `turn_on` either finds it in the list or is seen here.
        if self.is_on() {
            place(socket)?;
        }
        Ok(())
    }

    /// Before the tunnel's routes exist: every own socket, open or yet to be made, keeps to the
    /// machine's own link. Gives why an open one could not be bound: that one's packets go into
    /// the tunnel, never past it.
    pub fn turn_on(&self) -> io::Result<Vec<io::Error>> {
        let made = self.list();
        self.on.store(true, Ordering::SeqCst);
        let open = open_sockets()?;
        let own = |s: &&OwnedFd| cookie(s.as_fd()).is_some_and(|c| made.contains(&c));
        Ok(open
            .iter()
            .filter(own)
            .filter_map(|s| place(s.as_fd()).err())
            .collect())
    }

    /// Once nothing of the tunnel's is left. A socket already bound stays so.
    pub fn turn_off(&self) {
        self.on.store(false, Ordering::SeqCst);
    }

    fn list(&self) -> MutexGuard<'_, HashSet<u64>> {
        self.made.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// `SO_COOKIE` (Linux 4.12).
#[allow(unsafe_code)]
fn cookie(socket: BorrowedFd<'_>) -> Option<u64> {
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
fn open_sockets() -> io::Result<Vec<OwnedFd>> {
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

/// Binds `socket` to the link its family's default route names; one that is bound already is left.
fn place(socket: BorrowedFd<'_>) -> io::Result<()> {
    let at: SockaddrStorage = getsockname(socket.as_raw_fd())?;
    let v4 = at.family() == Some(AddressFamily::Inet);
    if loopback(&at) || !getsockopt(&socket, BindToDevice)?.is_empty() {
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
    setsockopt(&socket, BindToDevice, &link.into())?;
    Ok(())
}

fn loopback(at: &SockaddrStorage) -> bool {
    let v4 = at.as_sockaddr_in().is_some_and(|a| a.ip().is_loopback());
    v4 || at
        .as_sockaddr_in6()
        .is_some_and(|a| a.ip().to_canonical().is_loopback())
}
