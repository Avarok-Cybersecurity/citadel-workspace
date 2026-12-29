//! The local connection belongs to the person running the agent.
//!
//! When a connection arrives, the operating system is asked which user's socket is at the other
//! end, before a byte of it is read. The agent's own user goes on. Another user, no socket, more
//! than one, or a system that cannot say is a refusal, each with its own reason.
//!
//! - `mod.rs`: what is asked and how the answer is judged. Pure.
//! - `check.rs`: the check the transports hold, and the one reader behind it.
//! - `linux.rs`, `macos.rs`: the operating system, and nothing but it.
//! - `refusal_log.rs`: how often a refusal is written down.

mod check;
mod choice;
#[cfg(any(target_os = "linux", test))]
mod linux;
#[cfg(any(target_os = "linux", test))]
mod linux_wire;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
mod macos_socket;
mod refusal_log;

pub use check::{Caller, ConnectionOwners, OwnerCheck};
pub use choice::{ConnectionOwner, CONNECTION_OWNER_ENV, CONNECTION_OWNER_FLAG};
pub use refusal_log::OWNER_LOG_TARGET;

use std::fmt;
use std::net::{IpAddr, SocketAddr};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Protocol {
    Tcp,
    Udp,
}

/// One arriving connection, seen from the agent. Addresses are folded: a client that reached
/// `127.0.0.1` through an IPv6 socket is listed by the system as `::ffff:127.0.0.1`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Connection {
    pub protocol: Protocol,
    pub client: Endpoint,
    pub agent: Endpoint,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Endpoint {
    pub ip: IpAddr,
    pub port: u16,
}

impl Endpoint {
    pub fn new(ip: IpAddr, port: u16) -> Self {
        Self {
            ip: ip.to_canonical(),
            port,
        }
    }
}

impl From<SocketAddr> for Endpoint {
    fn from(addr: SocketAddr) -> Self {
        Self::new(addr.ip(), addr.port())
    }
}

/// One socket as the system lists it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SocketRow {
    pub protocol: Protocol,
    pub local: Endpoint,
    pub remote: Endpoint,
    /// TCP only: both ends are open. A closing socket is no longer a caller.
    pub established: bool,
    /// The user whose socket it is.
    pub owner: u32,
    /// Tells one socket held twice (a forked process) from two sockets.
    pub socket: u64,
}

impl Connection {
    pub fn new(protocol: Protocol, client: SocketAddr, agent: SocketAddr) -> Self {
        Self {
            protocol,
            client: client.into(),
            agent: agent.into(),
        }
    }

    /// Whether `row` is the client's end of this connection. A TCP socket names both ends, so
    /// both must match. A UDP socket need not name its peer, so it is the one on the source port.
    fn is_clients_end(&self, row: &SocketRow) -> bool {
        if row.protocol != self.protocol {
            return false;
        }
        match self.protocol {
            Protocol::Tcp => {
                row.established && row.local == self.client && row.remote == self.agent
            }
            Protocol::Udp => {
                row.local.port == self.client.port
                    && (row.local.ip == self.client.ip || row.local.ip.is_unspecified())
            }
        }
    }

    /// The owners of the sockets in `rows` at the client's end, one per socket.
    pub fn owners_in(&self, rows: &[SocketRow]) -> Vec<u32> {
        let mut seen: Vec<u64> = Vec::new();
        let mut owners = Vec::new();
        for row in rows.iter().filter(|row| self.is_clients_end(row)) {
            if !seen.contains(&row.socket) {
                seen.push(row.socket);
                owners.push(row.owner);
            }
        }
        owners
    }
}

/// Why the system gave no answer.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum LookupError {
    /// This system does not offer the query.
    Unavailable(String),
    /// The list kept changing while it was read.
    Changing,
    Failed(String),
}

impl fmt::Display for LookupError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Unavailable(why) => write!(f, "this system does not offer the query ({why})"),
            Self::Changing => write!(f, "the list of connections kept changing"),
            Self::Failed(why) => write!(f, "{why}"),
        }
    }
}

pub type Lookup = Result<Vec<u32>, LookupError>;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Refusal {
    OtherUser(u32),
    NotFound,
    /// Not found, and its own end is closed: there is nobody left to ask about.
    Gone,
    Several(usize),
    LookupFailed(LookupError),
}

/// A self-hoster with an older compose file looks in the container's log first.
const CONTAINER_HINT: &str = "If the agent runs in a container behind your own page, add \
     INTERNAL_SERVICE_CONNECTION_OWNER=any-user to its environment";

impl fmt::Display for Refusal {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::OtherUser(uid) => write!(
                f,
                "it belongs to another user of this computer (user id {uid}). {CONTAINER_HINT}"
            ),
            Self::NotFound => write!(
                f,
                "it was not found among this user's own programs: another user's, or on another \
                 system than the agent. {CONTAINER_HINT}"
            ),
            Self::Gone => write!(f, "it had closed before its owner was looked up"),
            Self::Several(n) => {
                write!(f, "{n} sockets share its port, so its owner is not certain")
            }
            Self::LookupFailed(e) => write!(
                f,
                "the lookup of its owner failed, which is a fault here and says nothing about \
                 who connected: {e}"
            ),
        }
    }
}

/// The WebSocket close code a refused page is told by, whatever the reason: a browser hides why
/// a handshake failed, so its handshake completes and is closed with this at once. The page may
/// be another user's, so the reason itself is in the log only.
pub const NOT_YOUR_AGENT: u16 = 4410;

/// The rule: exactly one socket, and it is `mine`.
pub fn decide(found: &Lookup, mine: u32) -> Result<(), Refusal> {
    match found {
        Err(e) => Err(Refusal::LookupFailed(e.clone())),
        Ok(owners) => match owners.as_slice() {
            [] => Err(Refusal::NotFound),
            [owner] if *owner == mine => Ok(()),
            [owner] => Err(Refusal::OtherUser(*owner)),
            several => Err(Refusal::Several(several.len())),
        },
    }
}

#[cfg(test)]
mod decide_tests;
#[cfg(all(test, any(target_os = "linux", target_os = "macos")))]
mod system_tests;
