//! The way out for the program's own connections: every socket that carries Citadel, and every
//! lookup of a name it connects to, goes through here.
//!
//! A program that also runs a tunnel for the whole machine has to keep these outside it, the
//! tunnel's own packets among them. It installs an [`Egress`] once, and nothing else has to know.
//! With none installed, everything here is what tokio and the operating system do on their own.

use std::collections::HashMap;
use std::future::Future;
use std::io;
use std::net::{IpAddr, SocketAddr};
#[cfg(unix)]
use std::os::fd::{AsFd, BorrowedFd};
use std::sync::OnceLock;
use std::time::Duration;

use crate::egress_use::current;
pub use crate::egress_use::Use;
use crate::tokio::net::{TcpSocket, TcpStream, UdpSocket};
use crate::Mutex;

/// Where a connection goes while the program's tunnel is on.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Side {
    /// Past the tunnel, by the machine's own link.
    Outside,
    /// Where everything the program does not make goes.
    Through,
}

/// How a program makes its own sockets.
#[cfg(unix)]
pub trait Egress: Send + Sync + 'static {
    /// Where a connection for `what` goes; `None` when whoever makes it did not say.
    fn side(&self, what: Option<Use>) -> Side;

    /// Runs `make`, which makes one socket for `side` and does not wait.
    fn making(&self, side: Side, make: &mut dyn FnMut()) -> io::Result<()>;

    /// The socket just made, before anything is sent on it. An error means it must not be used.
    fn made(&self, socket: BorrowedFd<'_>, made: Made) -> io::Result<()>;

    /// Whether the machine's traffic is in the program's tunnel, or held back by it.
    fn restricted(&self) -> bool;

    /// Whether the account `session_cid` hides this computer's address from other members.
    fn hides_address_of(&self, session_cid: u64) -> bool;

    /// Whether the other end of a connection for `what` may be told that this computer has
    /// `address`: one of the machine's own is not for a connection through the tunnel.
    fn offers(&self, what: Option<Use>, address: IpAddr) -> bool;
}

/// A socket as it was made.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Made {
    pub what: Option<Use>,
    pub side: Side,
    /// It is for this computer alone.
    pub near: bool,
}

/// How soon a question already asked ends once a tunnel or a block comes up.
const LOOK_AGAIN: Duration = Duration::from_millis(20);

#[path = "egress_names.rs"]
mod names;
pub use names::{lookup_host, lookup_host_port, outside, remember};

struct Door {
    #[cfg(unix)]
    egress: Option<Box<dyn Egress>>,
    /// What each name resolved to while the machine's own resolver answered it.
    known: Mutex<HashMap<String, Vec<SocketAddr>>>,
    /// What an earlier run of the program saved.
    saved: Mutex<HashMap<String, Vec<SocketAddr>>>,
}

static DOOR: OnceLock<Door> = OnceLock::new();

/// Installs the program's own way out. Before its first connection: once one is made, or a second
/// time, it is refused.
#[cfg(unix)]
pub fn install(egress: Box<dyn Egress>) -> io::Result<()> {
    DOOR.set(Door::new(Some(egress))).map_err(|_| {
        io::Error::new(
            io::ErrorKind::AlreadyExists,
            "connections already have a way out",
        )
    })
}

fn door() -> &'static Door {
    DOOR.get_or_init(|| {
        #[cfg(unix)]
        return Door::new(None);
        #[cfg(not(unix))]
        return Door::new();
    })
}

/// Whether what the program does not make here is in its tunnel, or held back by it: what it
/// would learn about this computer's own network would be about another.
pub fn restricted() -> bool {
    door().restricted()
}

/// Where a connection for `what` goes now.
pub fn side_of(what: Use) -> Side {
    door().side_of(Some(what))
}

/// Whether the other end of the connection being made may be told that this computer has
/// `address`.
pub fn offers(address: IpAddr) -> bool {
    #[cfg(unix)]
    if let Some(egress) = &door().egress {
        return egress.offers(current(), address);
    }
    let _ = address;
    true
}

/// Whether the account `session_cid` hides this computer's address from other members: its own
/// connections to them go through the program's tunnel.
pub fn hides_address_of(session_cid: u64) -> bool {
    #[cfg(unix)]
    return door()
        .egress
        .as_ref()
        .is_some_and(|egress| egress.hides_address_of(session_cid));
    #[cfg(not(unix))]
    {
        let _ = session_cid;
        false
    }
}

/// `asking`, which is about this computer's own network, for as long as nothing restricts it:
/// `None`, and dropped, once something does.
pub async fn while_outside<T>(asking: impl Future<Output = T>) -> Option<T> {
    door().while_outside(asking).await
}

/// One socket of the program's own, made by `make`.
#[cfg(unix)]
pub fn make<S: AsFd>(near: bool, make: impl FnOnce() -> io::Result<S>) -> io::Result<S> {
    door().make(near, make)
}

/// One socket of the program's own, made by `make`.
#[cfg(not(unix))]
pub fn make<S>(_near: bool, make: impl FnOnce() -> io::Result<S>) -> io::Result<S> {
    make()
}

/// `TcpStream::connect`, to one address.
pub async fn connect(to: SocketAddr) -> io::Result<TcpStream> {
    let socket = make(is_near(&to), || match to {
        SocketAddr::V4(_) => TcpSocket::new_v4(),
        SocketAddr::V6(_) => TcpSocket::new_v6(),
    })?;
    socket.connect(to).await
}

/// `UdpSocket::bind`, at one address.
pub fn bind_udp(at: SocketAddr) -> io::Result<UdpSocket> {
    let socket = bind_std_udp(at)?;
    socket.set_nonblocking(true)?;
    UdpSocket::from_std(socket)
}

/// `std::net::UdpSocket::bind`, at one address.
pub fn bind_std_udp(at: SocketAddr) -> io::Result<std::net::UdpSocket> {
    make(is_near(&at), || std::net::UdpSocket::bind(at))
}

/// Whether `at` is this computer's alone.
pub fn is_near(at: &SocketAddr) -> bool {
    at.ip().to_canonical().is_loopback()
}

impl Door {
    fn new(#[cfg(unix)] egress: Option<Box<dyn Egress>>) -> Self {
        Self {
            #[cfg(unix)]
            egress,
            known: Mutex::new(HashMap::new()),
            saved: Mutex::new(HashMap::new()),
        }
    }

    fn restricted(&self) -> bool {
        #[cfg(unix)]
        return self.egress.as_ref().is_some_and(|e| e.restricted());
        #[cfg(not(unix))]
        return false;
    }

    async fn while_outside<T>(&self, asking: impl Future<Output = T>) -> Option<T> {
        let restricted = async {
            while !self.restricted() {
                crate::time::sleep(LOOK_AGAIN).await;
            }
        };
        crate::tokio::select! {
            biased;
            () = restricted => None,
            answer = asking => (!self.restricted()).then_some(answer),
        }
    }

    #[cfg(unix)]
    fn make<S: AsFd>(&self, near: bool, make: impl FnOnce() -> io::Result<S>) -> io::Result<S> {
        let Some(egress) = &self.egress else {
            return make();
        };
        let what = current();
        let side = egress.side(what);
        let (mut make, mut made) = (Some(make), None);
        egress.making(side, &mut || made = make.take().map(|make| make()))?;
        let socket = made.ok_or_else(|| io::Error::other("no socket was made"))??;
        egress.made(socket.as_fd(), Made { what, side, near })?;
        Ok(socket)
    }

    fn side_of(&self, what: Option<Use>) -> Side {
        #[cfg(unix)]
        if let Some(egress) = &self.egress {
            return egress.side(what);
        }
        let _ = what;
        Side::Outside
    }
}

#[cfg(all(test, unix))]
#[path = "egress_tests.rs"]
mod tests;
