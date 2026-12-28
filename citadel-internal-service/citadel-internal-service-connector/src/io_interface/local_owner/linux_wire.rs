//! The kernel's socket query (sock_diag(7)) as bytes: requests out, socket rows in. Pure, so the
//! layout is tested on every system.

use super::{Endpoint, LookupError, Protocol, SocketRow};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

const HEADER: usize = 16;
const REQUEST: usize = 56;
const MESSAGE: usize = 72;

const SOCK_DIAG_BY_FAMILY: u16 = 20;
const NLMSG_ERROR: u16 = 2;
const NLMSG_DONE: u16 = 3;
const NLM_F_REQUEST: u16 = 1;
const NLM_F_DUMP: u16 = 0x300;
/// The kernel's own word that the list changed while it was listed.
const NLM_F_DUMP_INTR: u16 = 0x10;

const AF_INET: u8 = 2;
const AF_INET6: u8 = 10;
const TCP_ESTABLISHED: u8 = 1;
const ENOENT: i32 = 2;

/// What a user outside this process's own list of users is shown as (`overflowuid`). It names
/// nobody, so it never counts as an owner.
const NOBODY_IN_PARTICULAR: u32 = 65_534;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum Family {
    V4,
    V6,
}

impl Family {
    pub(super) fn of(ip: IpAddr) -> Self {
        match ip {
            IpAddr::V4(_) => Self::V4,
            IpAddr::V6(_) => Self::V6,
        }
    }

    fn number(self) -> u8 {
        match self {
            Self::V4 => AF_INET,
            Self::V6 => AF_INET6,
        }
    }
}

/// The one TCP socket from `local` to `remote`.
pub(super) fn tcp_request(local: Endpoint, remote: Endpoint, seq: u32) -> Vec<u8> {
    request(
        6,
        Family::of(local.ip),
        Some((local, remote)),
        local.port,
        0,
        seq,
    )
}

/// Every UDP socket of `family` on `port`, filtered by the kernel.
pub(super) fn udp_request(family: Family, port: u16, seq: u32) -> Vec<u8> {
    request(17, family, None, port, NLM_F_DUMP, seq)
}

fn request(
    protocol: u8,
    family: Family,
    pair: Option<(Endpoint, Endpoint)>,
    local_port: u16,
    flags: u16,
    seq: u32,
) -> Vec<u8> {
    let mut out = Vec::with_capacity(HEADER + REQUEST);
    out.extend(((HEADER + REQUEST) as u32).to_ne_bytes());
    out.extend(SOCK_DIAG_BY_FAMILY.to_ne_bytes());
    out.extend((NLM_F_REQUEST | flags).to_ne_bytes());
    out.extend(seq.to_ne_bytes());
    out.extend(0u32.to_ne_bytes());
    out.extend([family.number(), protocol, 0, 0]);
    out.extend(u32::MAX.to_ne_bytes()); // every state
    out.extend(local_port.to_be_bytes());
    out.extend(pair.map_or(0, |(_, remote)| remote.port).to_be_bytes());
    out.extend(pair.map_or([0; 16], |(local, _)| address(local.ip)));
    out.extend(pair.map_or([0; 16], |(_, remote)| address(remote.ip)));
    out.extend(0u32.to_ne_bytes()); // any interface
    out.extend([0xff; 8]); // no cookie
    out
}

fn address(ip: IpAddr) -> [u8; 16] {
    match ip {
        IpAddr::V4(v4) => {
            let mut out = [0; 16];
            out[..4].copy_from_slice(&v4.octets());
            out
        }
        IpAddr::V6(v6) => v6.octets(),
    }
}

/// How far an answer has come.
#[derive(Debug, PartialEq, Eq)]
pub(super) enum Reply {
    More,
    Done,
}

/// Read one datagram of the kernel's answer to `seq` into `rows`. `ENOENT` is the caller's to
/// read: no such socket for a single query, no such query for a list.
pub(super) fn read_reply(
    datagram: &[u8],
    seq: u32,
    protocol: Protocol,
    rows: &mut Vec<SocketRow>,
) -> Result<Reply, Answered> {
    let mut rest = datagram;
    while !rest.is_empty() {
        let len = u32_at(rest, 0)? as usize;
        let body = rest.get(HEADER..len).ok_or_else(Answered::garbled)?;
        let (kind, flags) = (u16_at(rest, 4)?, u16_at(rest, 6)?);
        if u32_at(rest, 8)? != seq {
            return Err(Answered::garbled());
        }
        if flags & NLM_F_DUMP_INTR != 0 {
            return Err(Answered::Error(LookupError::Changing));
        }
        match kind {
            NLMSG_DONE => return Ok(Reply::Done),
            NLMSG_ERROR => return Err(Answered::errno(u32_at(body, 0)? as i32)),
            SOCK_DIAG_BY_FAMILY => rows.extend(row(body, protocol)?),
            _ => return Err(Answered::garbled()),
        }
        rest = rest.get(len.next_multiple_of(4)..).unwrap_or_default();
    }
    Ok(Reply::More)
}

/// A reply that is not rows.
#[derive(Debug, PartialEq, Eq)]
pub(super) enum Answered {
    NoSuchEntry,
    Error(LookupError),
}

impl Answered {
    fn garbled() -> Self {
        Self::Error(LookupError::Failed(
            "the kernel's answer made no sense".into(),
        ))
    }

    fn errno(code: i32) -> Self {
        if code == -ENOENT {
            return Self::NoSuchEntry;
        }
        let why = std::io::Error::from_raw_os_error(-code).to_string();
        Self::Error(LookupError::Failed(why))
    }
}

/// `None` for a socket no process holds any longer, which the kernel lists as user 0's.
fn row(body: &[u8], protocol: Protocol) -> Result<Option<SocketRow>, Answered> {
    let body = body.get(..MESSAGE).ok_or_else(Answered::garbled)?;
    let (owner, inode) = (u32_at(body, 64)?, u32_at(body, 68)?);
    if inode == 0 {
        return Ok(None);
    }
    if owner == NOBODY_IN_PARTICULAR {
        let why = "its owner is outside this system's list of users";
        return Err(Answered::Error(LookupError::Failed(why.into())));
    }
    let endpoint = |at: usize, port: usize| -> Result<Endpoint, Answered> {
        let ip: IpAddr = match body[0] {
            AF_INET => Ipv4Addr::from(bytes::<4>(body, at)?).into(),
            AF_INET6 => Ipv6Addr::from(bytes::<16>(body, at)?).into(),
            _ => return Err(Answered::garbled()),
        };
        Ok(Endpoint::new(ip, u16::from_be_bytes(bytes(body, port)?)))
    };
    Ok(Some(SocketRow {
        protocol,
        local: endpoint(8, 4)?,
        remote: endpoint(24, 6)?,
        established: body[1] == TCP_ESTABLISHED,
        owner,
        socket: inode.into(),
    }))
}

fn bytes<const N: usize>(from: &[u8], at: usize) -> Result<[u8; N], Answered> {
    from.get(at..at + N)
        .and_then(|b| b.try_into().ok())
        .ok_or_else(Answered::garbled)
}
fn u32_at(from: &[u8], at: usize) -> Result<u32, Answered> {
    bytes(from, at).map(u32::from_ne_bytes)
}
fn u16_at(from: &[u8], at: usize) -> Result<u16, Answered> {
    bytes(from, at).map(u16::from_ne_bytes)
}

#[cfg(test)]
#[path = "linux_wire_tests.rs"]
pub(super) mod tests;
