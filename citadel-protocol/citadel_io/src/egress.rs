//! The way out for the program's own connections: every socket that carries Citadel, and every
//! lookup of a name it connects to, goes through here.
//!
//! A program that also runs a tunnel for the whole machine has to keep these outside it, the
//! tunnel's own packets among them. It installs an [`Egress`] once, and nothing else has to know.
//! With none installed, everything here is what tokio and the operating system do on their own.

use std::collections::HashMap;
use std::future::Future;
use std::io;
use std::net::SocketAddr;
#[cfg(unix)]
use std::os::fd::{AsFd, BorrowedFd};
use std::sync::OnceLock;
use std::time::Duration;

use crate::tokio::net::{TcpSocket, TcpStream, UdpSocket};
use crate::Mutex;

/// How a program makes its own sockets.
#[cfg(unix)]
pub trait Egress: Send + Sync + 'static {
    /// Runs `make`, which makes one socket and does not wait.
    fn making(&self, make: &mut dyn FnMut()) -> io::Result<()>;

    /// The socket just made, before anything is sent on it. `near`: it is for this computer
    /// alone. An error means it must not be used.
    fn made(&self, socket: BorrowedFd<'_>, near: bool) -> io::Result<()>;

    /// Whether the machine's traffic is in the program's tunnel, or held back by it.
    fn restricted(&self) -> bool;
}

/// How long the system may take over a name when what it said earlier will do. Its question goes
/// into the tunnel, which answers nobody while it is down. Short: a dial's four seconds
/// (`TRANSPORT_CONNECT_TIMEOUT`) hold this wait and the connection after it.
const SYSTEM_LOOKUP: Duration = Duration::from_secs(1);
/// The names of a person's own servers, relays and peers' relays: tens.
const NAMES_KEPT: usize = 256;
/// How soon a question already asked ends once a tunnel or a block comes up.
const LOOK_AGAIN: Duration = Duration::from_millis(20);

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

/// What `host` resolved to in an earlier run, for when nobody answers for it in this one: behind
/// a block, or with the resolver down. It says only where to connect. Whoever saves an address
/// has a server that proves its name there.
pub fn remember(host: &str, port: u16, found: Vec<SocketAddr>) {
    door().remember(&name_of(host, port), found);
}

/// What `host` last resolved to in this run with nothing in the way: what is worth saving.
pub fn outside(host: &str, port: u16) -> Option<Vec<SocketAddr>> {
    door().outside(&name_of(host, port))
}

fn name_of(host: &str, port: u16) -> String {
    format!("{host}:{port}")
}

/// The addresses of `name`, a `host:port`.
pub async fn lookup_host(name: &str) -> io::Result<Vec<SocketAddr>> {
    door()
        .look_up(name.to_owned(), crate::tokio::net::lookup_host(name))
        .await
}

/// The addresses of `host`, with `port`.
pub async fn lookup_host_port(host: &str, port: u16) -> io::Result<Vec<SocketAddr>> {
    door()
        .look_up(
            name_of(host, port),
            crate::tokio::net::lookup_host((host, port)),
        )
        .await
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
        let (mut make, mut made) = (Some(make), None);
        egress.making(&mut || made = make.take().map(|make| make()))?;
        let socket = made.ok_or_else(|| io::Error::other("no socket was made"))??;
        egress.made(socket.as_fd(), near)?;
        Ok(socket)
    }

    fn remember(&self, name: &str, found: Vec<SocketAddr>) {
        let _earlier = self.saved.lock().insert(name.to_owned(), found);
    }

    fn outside(&self, name: &str) -> Option<Vec<SocketAddr>> {
        self.known.lock().get(name).cloned()
    }

    /// In the tunnel a name may mean an address only the tunnel reaches, so what it meant outside
    /// comes first, and the tunnel's answer after it.
    async fn look_up(
        &self,
        name: String,
        system: impl Future<Output = io::Result<impl Iterator<Item = SocketAddr>>>,
    ) -> io::Result<Vec<SocketAddr>> {
        let saved = || self.saved.lock().get(&name).cloned();
        if !self.restricted() {
            let found: Vec<_> = match system.await {
                Ok(found) => found.collect(),
                Err(why) => return saved().ok_or(why),
            };
            // A tunnel that came up meanwhile may have given this answer.
            let mut known = self.known.lock();
            let room = known.len() < NAMES_KEPT || known.contains_key(&name);
            if !found.is_empty() && room && !self.restricted() {
                known.insert(name, found.clone());
            }
            return Ok(found);
        }
        let Some(mut found) = self.outside(&name).or_else(saved) else {
            return Ok(system.await?.collect());
        };
        if let Ok(Ok(now)) = crate::time::timeout(SYSTEM_LOOKUP, system).await {
            for address in now {
                if !found.contains(&address) {
                    found.push(address);
                }
            }
        }
        Ok(found)
    }
}

#[cfg(all(test, unix))]
#[path = "egress_tests.rs"]
mod tests;
