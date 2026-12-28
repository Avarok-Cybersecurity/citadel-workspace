//! macOS: which UDP sockets of this user's stand for a caller, and which only `same-user` takes.

use super::*;
use std::os::fd::AsRawFd;

fn strict() -> OwnerCheck {
    let me = effective_user();
    OwnerCheck::asking(macos::OwnProcesses::including_this_one(me).strict(), me).unwrap()
}

fn set(socket: &UdpSocket, option: libc::c_int) {
    let on: libc::c_int = 1;
    // SAFETY: the socket is open, and the option is an int read during the call.
    let set = unsafe {
        libc::setsockopt(
            socket.as_raw_fd(),
            libc::SOL_SOCKET,
            option,
            (&on as *const libc::c_int).cast(),
            size_of::<libc::c_int>() as libc::socklen_t,
        )
    };
    assert_eq!(set, 0);
}

/// As Firefox and Safari hold their ports, and as Chrome does.
#[tokio::test]
async fn strict_takes_only_a_port_held_alone() {
    let _alone = STARTS_A_PROGRAM.read().await;
    let (firefox, agent, asked) = udp();
    assert_eq!(strict().admit(asked).await, Err(Refusal::NotFound));
    firefox.connect(agent.local_addr().unwrap()).unwrap();
    assert_eq!(strict().admit(asked).await, Ok(()), "as Chrome's");
    for option in [libc::SO_REUSEADDR, libc::SO_REUSEPORT] {
        let (safari, agent, asked) = udp();
        safari.connect(agent.local_addr().unwrap()).unwrap();
        set(&safari, option);
        assert_eq!(strict().admit(asked).await, Err(Refusal::NotFound));
        assert_eq!(check().admit(asked).await, Ok(()), "{option:#x}");
    }
}

/// On the caller's port, and yet none of these can have sent its packet.
#[tokio::test]
async fn a_socket_that_could_not_have_sent_the_packet_is_not_the_callers() {
    let _alone = STARTS_A_PROGRAM.read().await;
    let (client, _agent, asked) = udp();
    let elsewhere = UdpSocket::bind((V4, 0)).unwrap();
    client.connect(elsewhere.local_addr().unwrap()).unwrap();
    assert_eq!(check().admit(asked).await, Err(Refusal::NotFound), "peer");

    let six = UdpSocket::bind((V6, 0)).unwrap();
    let port = six.local_addr().unwrap().port();
    let asked = Connection {
        client: Endpoint::new(V4, port),
        ..asked
    };
    assert_eq!(check().admit(asked).await, Err(Refusal::NotFound), "::1");
}

/// An IPv6 socket on every address speaks IPv4 too, unless it was told not to.
#[tokio::test]
async fn an_ipv6_socket_counts_for_ipv4_only_if_it_speaks_it() {
    let _alone = STARTS_A_PROGRAM.read().await;
    let agent = UdpSocket::bind((V4, 0)).unwrap();
    for (only_six, expected) in [(false, Ok(())), (true, Err(Refusal::NotFound))] {
        let socket = ipv6_everywhere(only_six);
        let port = socket.local_addr().unwrap().port();
        let asked = Connection::new(
            Protocol::Udp,
            (V4, port).into(),
            agent.local_addr().unwrap(),
        );
        assert_eq!(
            check().admit(asked).await,
            expected,
            "IPv6 only: {only_six}"
        );
    }
}

/// The option has to be set before the bind, which the standard library's socket has done.
fn ipv6_everywhere(only_six: bool) -> UdpSocket {
    use std::os::fd::{FromRawFd, OwnedFd};
    let only = libc::c_int::from(only_six);
    let any = libc::sockaddr_in6 {
        sin6_len: size_of::<libc::sockaddr_in6>() as u8,
        sin6_family: libc::AF_INET6 as libc::sa_family_t,
        sin6_port: 0,
        sin6_flowinfo: 0,
        sin6_addr: libc::in6_addr { s6_addr: [0; 16] },
        sin6_scope_id: 0,
    };
    // SAFETY: a new socket nothing else owns; each pointer is to a local of the length given.
    unsafe {
        let fd = libc::socket(libc::AF_INET6, libc::SOCK_DGRAM, 0);
        assert!(fd >= 0);
        let socket = OwnedFd::from_raw_fd(fd);
        let int = size_of::<libc::c_int>() as libc::socklen_t;
        let only = (&only as *const libc::c_int).cast();
        assert_eq!(
            libc::setsockopt(fd, libc::IPPROTO_IPV6, libc::IPV6_V6ONLY, only, int),
            0
        );
        let len = any.sin6_len.into();
        assert_eq!(
            libc::bind(fd, (&any as *const libc::sockaddr_in6).cast(), len),
            0
        );
        socket.into()
    }
}
