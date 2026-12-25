//! One socket of a process, as macOS describes it: `struct socket_fdinfo` of sys/proc_info.h, whose
//! fields read here are the same from macOS 13 to 26 and on both architectures.

use super::{Endpoint, Protocol, SocketRow};
use std::ffi::c_int;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

const PROC_PIDFDSOCKETINFO: c_int = 3;
/// `struct socket_fdinfo`, the same on both architectures.
const SOCKET_INFO: usize = 792;
const SOCKINFO_IN: c_int = 1;
const SOCKINFO_TCP: c_int = 2;
const TSI_S_ESTABLISHED: c_int = 4;
/// SO_REUSEADDR and SO_REUSEPORT: the port may have another holder.
const PORT_MAY_BE_SHARED: u16 = 0x0004 | 0x0200;
pub(super) const INI_IPV4: u8 = 1;
pub(super) const INI_IPV6: u8 = 2;

#[derive(Clone, Copy)]
pub(super) struct Held {
    pub row: SocketRow,
    /// SO_REUSEADDR or SO_REUSEPORT is set.
    pub shareable: bool,
    /// INI_IPV4, INI_IPV6, or both for an IPv6 socket that takes IPv4 too.
    pub families: u8,
}

pub(super) fn held(pid: libc::pid_t, file: i32, owner: u32) -> Option<Held> {
    parsed(&read(pid, file)?, owner)
}

fn read(pid: libc::pid_t, file: i32) -> Option<[u8; SOCKET_INFO]> {
    #[repr(align(8))]
    struct Aligned([u8; SOCKET_INFO]);
    let mut info = Aligned([0; SOCKET_INFO]);
    let size = SOCKET_INFO as c_int;
    // SAFETY: the pointer and length describe `info`.
    let got = unsafe {
        libc::proc_pidfdinfo(
            pid,
            file,
            PROC_PIDFDSOCKETINFO,
            info.0.as_mut_ptr().cast(),
            size,
        )
    };
    (got == size).then_some(info.0)
}

/// `None` for a socket that is neither TCP nor UDP over IP.
fn parsed(info: &[u8; SOCKET_INFO], owner: u32) -> Option<Held> {
    let protocol = match int(info, 256) {
        SOCKINFO_TCP => Protocol::Tcp,
        SOCKINFO_IN => Protocol::Udp,
        _ => return None,
    };
    let v4 = info[288] & INI_IPV4 != 0;
    let endpoint = |address: usize, port: usize| {
        let ip: IpAddr = if v4 {
            Ipv4Addr::from(bytes::<4>(info, address + 12)).into()
        } else {
            Ipv6Addr::from(bytes::<16>(info, address)).into()
        };
        // The port is in network order in the low half of an int.
        Endpoint::new(ip, u16::from_be_bytes(bytes(info, port)))
    };
    let row = SocketRow {
        protocol,
        local: endpoint(312, 268),
        remote: endpoint(296, 264),
        established: int(info, 344) == TSI_S_ESTABLISHED,
        owner,
        socket: u64::from_ne_bytes(bytes(info, 160)),
    };
    Some(Held {
        row,
        shareable: u16::from_ne_bytes(bytes(info, 188)) & PORT_MAY_BE_SHARED != 0,
        families: info[288],
    })
}

fn bytes<const N: usize>(info: &[u8; SOCKET_INFO], at: usize) -> [u8; N] {
    std::array::from_fn(|i| info[at + i])
}
fn int(info: &[u8; SOCKET_INFO], at: usize) -> c_int {
    c_int::from_ne_bytes(bytes(info, at))
}
