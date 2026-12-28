//! Linux: the kernel's socket query (sock_diag(7)). TCP is asked for the one socket with these
//! addresses and ports; UDP for every socket on the source port, in both address families.
//! No privilege is needed. Where the kernel has no such query, the answer is an error.

use super::linux_wire::{read_reply, tcp_request, udp_request, Answered, Family, Reply};
#[cfg(target_os = "linux")]
use super::ConnectionOwners;
use super::{Connection, Lookup, LookupError, Protocol, SocketRow};

/// How often a list the kernel says changed under it is asked for again.
const TRIES: usize = 3;

/// One exchange with the kernel: a request, then datagrams until `next` has seen the end.
pub(super) trait Kernel {
    fn send(&mut self, request: &[u8]) -> Result<(), LookupError>;
    fn receive(&mut self) -> Result<Vec<u8>, LookupError>;
}

pub(super) fn look_up(kernel: &mut impl Kernel, asked: &Connection, seq: &mut u32) -> Lookup {
    let rows = match asked.protocol {
        Protocol::Tcp => tcp(kernel, asked, seq)?,
        Protocol::Udp => udp(kernel, asked, seq)?,
    };
    Ok(asked.owners_in(&rows))
}

fn tcp(
    k: &mut impl Kernel,
    asked: &Connection,
    seq: &mut u32,
) -> Result<Vec<SocketRow>, LookupError> {
    let mut one = |local, remote| {
        *seq += 1;
        exchange(
            k,
            &tcp_request(local, remote, *seq),
            *seq,
            Protocol::Tcp,
            false,
        )
    };
    match one(asked.client, asked.agent) {
        Ok(rows) => Ok(rows),
        Err(Answered::Error(e)) => Err(e),
        // "No such entry" is also what a kernel without the query says. The agent's own end of
        // this connection is certainly there, so asking for it tells the two apart.
        Err(Answered::NoSuchEntry) => match one(asked.agent, asked.client) {
            Ok(_) => Ok(Vec::new()),
            Err(Answered::NoSuchEntry) => Err(no_query("tcp")),
            Err(Answered::Error(e)) => Err(e),
        },
    }
}

fn udp(
    k: &mut impl Kernel,
    asked: &Connection,
    seq: &mut u32,
) -> Result<Vec<SocketRow>, LookupError> {
    let mut rows = Vec::new();
    for family in [Family::V4, Family::V6] {
        rows.extend(udp_list(k, family, asked.client.port, seq)?);
    }
    Ok(rows)
}

fn udp_list(
    k: &mut impl Kernel,
    family: Family,
    port: u16,
    seq: &mut u32,
) -> Result<Vec<SocketRow>, LookupError> {
    for _ in 0..TRIES {
        *seq += 1;
        match exchange(
            k,
            &udp_request(family, port, *seq),
            *seq,
            Protocol::Udp,
            true,
        ) {
            Ok(rows) => return Ok(rows),
            Err(Answered::NoSuchEntry) => return Err(no_query("udp")),
            Err(Answered::Error(LookupError::Changing)) => {}
            Err(Answered::Error(e)) => return Err(e),
        }
    }
    Err(LookupError::Changing)
}

fn no_query(which: &str) -> LookupError {
    LookupError::Unavailable(format!("the kernel's {which}_diag module is missing"))
}

fn exchange(
    k: &mut impl Kernel,
    request: &[u8],
    seq: u32,
    protocol: Protocol,
    list: bool,
) -> Result<Vec<SocketRow>, Answered> {
    k.send(request).map_err(Answered::Error)?;
    let mut rows = Vec::new();
    loop {
        let datagram = k.receive().map_err(Answered::Error)?;
        let reply = read_reply(&datagram, seq, protocol, &mut rows)?;
        // A single query is one datagram; a list says when it ends.
        if reply == Reply::Done || !list {
            return Ok(rows);
        }
    }
}

#[cfg(target_os = "linux")]
pub(super) use socket::SocketQuery;

#[cfg(target_os = "linux")]
mod socket {
    use super::*;
    use std::io::Error;
    use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};

    /// The kernel answers at once; this only bounds a kernel that does not.
    const PATIENCE: libc::timeval = libc::timeval {
        tv_sec: 1,
        tv_usec: 0,
    };

    struct Netlink(OwnedFd);

    fn failed(what: &str) -> LookupError {
        LookupError::Failed(format!("{what}: {}", Error::last_os_error()))
    }

    impl Netlink {
        fn open() -> Result<Self, LookupError> {
            let kind = libc::SOCK_RAW | libc::SOCK_CLOEXEC;
            // SAFETY: plain socket(2); the descriptor is owned as soon as it is known to be one.
            let fd = unsafe { libc::socket(libc::AF_NETLINK, kind, libc::NETLINK_SOCK_DIAG) };
            if fd < 0 {
                return Err(failed("could not open the kernel's socket query"));
            }
            let fd = unsafe { OwnedFd::from_raw_fd(fd) };
            // SAFETY: the pointer and length describe `PATIENCE`.
            let set = unsafe {
                libc::setsockopt(
                    fd.as_raw_fd(),
                    libc::SOL_SOCKET,
                    libc::SO_RCVTIMEO,
                    (&PATIENCE as *const libc::timeval).cast(),
                    std::mem::size_of::<libc::timeval>() as libc::socklen_t,
                )
            };
            if set < 0 {
                return Err(failed("could not bound the kernel's socket query"));
            }
            Ok(Self(fd))
        }
    }

    impl Kernel for Netlink {
        fn send(&mut self, request: &[u8]) -> Result<(), LookupError> {
            // SAFETY: the pointer and length describe `request`. An unconnected netlink socket
            // sends to the kernel.
            let sent = unsafe {
                libc::send(
                    self.0.as_raw_fd(),
                    request.as_ptr().cast(),
                    request.len(),
                    0,
                )
            };
            match usize::try_from(sent) {
                Ok(n) if n == request.len() => Ok(()),
                _ => Err(failed("could not ask the kernel")),
            }
        }

        fn receive(&mut self) -> Result<Vec<u8>, LookupError> {
            let mut buffer = vec![0u8; 32 * 1024];
            // SAFETY: the pointer and length describe `buffer`; MSG_TRUNC returns the real length.
            let got = unsafe {
                libc::recv(
                    self.0.as_raw_fd(),
                    buffer.as_mut_ptr().cast(),
                    buffer.len(),
                    libc::MSG_TRUNC,
                )
            };
            match usize::try_from(got) {
                Ok(n) if (1..=buffer.len()).contains(&n) => {
                    buffer.truncate(n);
                    Ok(buffer)
                }
                Ok(_) => Err(LookupError::Failed(
                    "the kernel's answer was cut short".into(),
                )),
                Err(_) => Err(failed("the kernel did not answer")),
            }
        }
    }

    pub(in super::super) struct SocketQuery;

    impl ConnectionOwners for SocketQuery {
        /// A socket per read, so nothing is left over from a query that failed half-way.
        fn owners(&mut self, asked: &[Connection]) -> Vec<Lookup> {
            let mut seq = 0;
            asked
                .iter()
                .map(|one| look_up(&mut Netlink::open()?, one, &mut seq))
                .collect()
        }
    }
}

#[cfg(test)]
#[path = "linux_tests.rs"]
mod tests;
