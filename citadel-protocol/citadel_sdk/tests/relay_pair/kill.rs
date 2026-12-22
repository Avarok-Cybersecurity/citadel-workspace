//! Cutting a UDP path at the OS level, for the tests that lose a direct route on purpose.

/// How nextest says it runs every test in a process of its own. The killers below act on every
/// UDP socket in the process, so they are only safe where the process holds one test: under plain
/// `cargo test` the binary's tests are threads of one process, and a kill reaches the sockets of
/// whichever test is mid-handshake beside it (#525's aborts).
#[cfg(unix)]
const ONE_TEST_PER_PROCESS: &str = "process-per-test";

/// Whether a process whose nextest execution mode is `mode` holds only the running test.
#[cfg(unix)]
pub fn holds_only_this_test(mode: Option<&str>) -> Result<(), String> {
    match mode {
        Some(ONE_TEST_PER_PROCESS) => Ok(()),
        other => Err(format!(
            "this test kills UDP sockets process-wide, so it runs only in a process of its own \
             (`cargo nextest run`); NEXTEST_EXECUTION_MODE is {other:?}"
        )),
    }
}

#[cfg(unix)]
fn assert_only_this_test() {
    let mode = std::env::var("NEXTEST_EXECUTION_MODE").ok();
    if let Err(refusal) = holds_only_this_test(mode.as_deref()) {
        panic!("{refusal}");
    }
}

/// Cuts a UDP path at the OS level: every descriptor in this process bound to `addr`'s port
/// is atomically replaced (`dup2`) by a fresh, unregistered socket on another port. The owner
/// keeps its descriptor number but nothing arrives on it again, and what it sends leaves from
/// a port nobody knows, which is what a dead network path looks like from both ends. Returns
/// how many descriptors were replaced.
#[cfg(unix)]
pub fn kill_udp_socket(addr: std::net::SocketAddr) -> usize {
    kill_udp_sockets(addr.ip(), |bound| bound.port() == addr.port())
}

/// [`kill_udp_socket`] for every UDP socket bound to `ip` itself, whatever its port.
#[cfg(unix)]
pub fn kill_udp_sockets_at(ip: std::net::IpAddr) -> usize {
    assert_only_this_test();
    kill_udp_sockets(ip, |bound| bound.ip() == ip)
}

#[cfg(unix)]
fn kill_udp_sockets(ip: std::net::IpAddr, chosen: impl Fn(std::net::SocketAddr) -> bool) -> usize {
    use std::mem::{size_of, zeroed};
    let family = if ip.is_ipv4() {
        libc::AF_INET
    } else {
        libc::AF_INET6
    };
    let max_fd = unsafe {
        let mut limit: libc::rlimit = zeroed();
        if libc::getrlimit(libc::RLIMIT_NOFILE, &mut limit) == 0 {
            (limit.rlim_cur as i64).min(65_536) as i32
        } else {
            4096
        }
    };
    let mut replaced = 0;
    for fd in 0..max_fd {
        // SAFETY: getsockname/getsockopt only write into the buffers passed with their sizes;
        // an fd that is not a socket (or not open) makes them fail, and it is skipped.
        let bound_here = unsafe {
            let mut storage: libc::sockaddr_storage = zeroed();
            let mut len = size_of::<libc::sockaddr_storage>() as libc::socklen_t;
            if libc::getsockname(fd, &mut storage as *mut _ as *mut libc::sockaddr, &mut len) != 0
                || storage.ss_family as i32 != family
            {
                continue;
            }
            let mut kind: libc::c_int = 0;
            let mut kind_len = size_of::<libc::c_int>() as libc::socklen_t;
            if libc::getsockopt(
                fd,
                libc::SOL_SOCKET,
                libc::SO_TYPE,
                &mut kind as *mut _ as *mut libc::c_void,
                &mut kind_len,
            ) != 0
                || kind != libc::SOCK_DGRAM
            {
                continue;
            }
            chosen(if family == libc::AF_INET {
                let bound = &*(&storage as *const _ as *const libc::sockaddr_in);
                let ip = std::net::Ipv4Addr::from(u32::from_be(bound.sin_addr.s_addr));
                std::net::SocketAddr::new(ip.into(), u16::from_be(bound.sin_port))
            } else {
                let bound = &*(&storage as *const _ as *const libc::sockaddr_in6);
                let ip = std::net::Ipv6Addr::from(bound.sin6_addr.s6_addr);
                std::net::SocketAddr::new(ip.into(), u16::from_be(bound.sin6_port))
            })
        };
        if !bound_here {
            continue;
        }
        let bind_to = std::net::SocketAddr::new(ip, 0);
        let replacement = std::net::UdpSocket::bind(bind_to).expect("replacement socket");
        replacement.set_nonblocking(true).unwrap();
        use std::os::fd::AsRawFd;
        // SAFETY: `fd` is an open socket in this process; dup2 atomically points it at the
        // replacement, and `replacement` is closed on drop, leaving `fd` its only reference.
        assert!(unsafe { libc::dup2(replacement.as_raw_fd(), fd) } == fd);
        replaced += 1;
    }
    replaced
}

#[cfg(all(test, unix))]
mod process_guard_tests {
    use super::holds_only_this_test;

    #[test]
    fn a_socket_kill_runs_only_in_a_process_of_its_own() {
        assert_eq!(holds_only_this_test(Some("process-per-test")), Ok(()));
        assert!(
            holds_only_this_test(None).is_err(),
            "plain cargo test shares the process"
        );
        assert!(holds_only_this_test(Some("process-per-test-group")).is_err());
    }
}
