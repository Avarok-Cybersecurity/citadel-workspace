//! Every way a connection is accepted or refused, on every system, without the system.

use super::*;
use std::net::{Ipv4Addr, Ipv6Addr};

const ME: u32 = 501;
const SOMEONE: u32 = 502;
const AGENT: &str = "127.0.0.1:40123";
const CLIENT: &str = "127.0.0.1:50001";

fn at(addr: &str) -> SocketAddr {
    addr.parse().unwrap()
}

fn row(protocol: Protocol, local: &str, remote: &str, owner: u32, socket: u64) -> SocketRow {
    SocketRow {
        protocol,
        local: at(local).into(),
        remote: at(remote).into(),
        established: true,
        owner,
        socket,
    }
}

fn judge(protocol: Protocol, rows: &[SocketRow]) -> Result<(), Refusal> {
    let asked = Connection::new(protocol, at(CLIENT), at(AGENT));
    decide(&Ok(asked.owners_in(rows)), ME)
}

#[test]
fn only_one_socket_of_this_user_goes_on() {
    use Protocol::*;
    let tcp = |owner, socket| row(Tcp, CLIENT, AGENT, owner, socket);
    let udp = |local, owner, socket| row(Udp, local, "0.0.0.0:0", owner, socket);
    let mine = tcp(ME, 1);
    for (what, protocol, rows, expected) in [
        ("mine", Tcp, vec![mine], Ok(())),
        (
            "another's",
            Tcp,
            vec![tcp(SOMEONE, 1)],
            Err(Refusal::OtherUser(SOMEONE)),
        ),
        ("root's", Tcp, vec![tcp(0, 1)], Err(Refusal::OtherUser(0))),
        ("nobody's", Tcp, vec![], Err(Refusal::NotFound)),
        (
            "two, one another's",
            Tcp,
            vec![mine, tcp(SOMEONE, 2)],
            Err(Refusal::Several(2)),
        ),
        (
            "two, both mine",
            Tcp,
            vec![mine, tcp(ME, 2)],
            Err(Refusal::Several(2)),
        ),
        ("one held by two processes", Tcp, vec![mine, mine], Ok(())),
        (
            "only a UDP socket",
            Tcp,
            vec![udp(CLIENT, ME, 1)],
            Err(Refusal::NotFound),
        ),
        ("udp, mine", Udp, vec![udp(CLIENT, ME, 1)], Ok(())),
        (
            "udp, on every address",
            Udp,
            vec![udp("0.0.0.0:50001", ME, 1)],
            Ok(()),
        ),
        (
            "udp, on every IPv6 address",
            Udp,
            vec![udp("[::]:50001", ME, 1)],
            Ok(()),
        ),
        (
            "udp, on another address",
            Udp,
            vec![udp("127.0.0.2:50001", ME, 1)],
            Err(Refusal::NotFound),
        ),
        (
            "udp, on another port",
            Udp,
            vec![udp("127.0.0.1:50002", ME, 1)],
            Err(Refusal::NotFound),
        ),
        (
            "udp, a second on every address",
            Udp,
            vec![udp(CLIENT, ME, 1), udp("0.0.0.0:50001", SOMEONE, 2)],
            Err(Refusal::Several(2)),
        ),
    ] {
        assert_eq!(judge(protocol, &rows), expected, "{what}");
    }
}

/// The agent's own end has the same two addresses the other way round, and is this user's. Were
/// it to count, every caller would pass.
#[test]
fn the_agents_own_end_is_never_the_caller() {
    let own_end = row(Protocol::Tcp, AGENT, CLIENT, ME, 1);
    let listener = row(Protocol::Udp, AGENT, "0.0.0.0:0", ME, 2);
    assert_eq!(judge(Protocol::Tcp, &[own_end]), Err(Refusal::NotFound));
    assert_eq!(judge(Protocol::Udp, &[listener]), Err(Refusal::NotFound));
}

#[test]
fn a_tcp_socket_must_match_at_both_ends_and_be_open() {
    for (what, local, remote) in [
        ("another agent", CLIENT, "127.0.0.1:40124"),
        ("another port of the client's", "127.0.0.1:50002", AGENT),
    ] {
        let near = row(Protocol::Tcp, local, remote, ME, 1);
        assert_eq!(
            judge(Protocol::Tcp, &[near]),
            Err(Refusal::NotFound),
            "{what}"
        );
    }
    let closing = SocketRow {
        established: false,
        ..row(Protocol::Tcp, CLIENT, AGENT, ME, 1)
    };
    assert_eq!(judge(Protocol::Tcp, &[closing]), Err(Refusal::NotFound));
}

/// A client reaching 127.0.0.1 through an IPv6 socket is listed with mapped addresses, while the
/// agent's end is IPv4.
#[test]
fn a_mapped_ipv6_socket_is_the_same_caller() {
    let mapped = |owner| {
        row(
            Protocol::Tcp,
            "[::ffff:127.0.0.1]:50001",
            "[::ffff:127.0.0.1]:40123",
            owner,
            1,
        )
    };
    assert_eq!(judge(Protocol::Tcp, &[mapped(ME)]), Ok(()));
    assert_eq!(
        judge(Protocol::Tcp, &[mapped(SOMEONE)]),
        Err(Refusal::OtherUser(SOMEONE))
    );
    assert_ne!(
        Endpoint::new(Ipv6Addr::LOCALHOST.into(), 1),
        Endpoint::new(Ipv4Addr::LOCALHOST.into(), 1),
        "::1 is another address, not another spelling"
    );
}

#[test]
fn a_lookup_that_fails_is_a_refusal_that_says_so() {
    let failed = decide(&Err(LookupError::Changing), ME).unwrap_err();
    assert_eq!(failed, Refusal::LookupFailed(LookupError::Changing));
    let said = failed.to_string();
    assert!(said.contains("lookup of its owner failed"), "{said}");
    assert!(!said.contains("another user"), "{said}");
}

/// Someone whose old compose file has not got the line looks in the container's log first.
#[test]
fn a_refused_container_is_told_the_line_to_add() {
    for refusal in [Refusal::OtherUser(1001), Refusal::NotFound] {
        let said = refusal.to_string();
        let line = format!("{CONNECTION_OWNER_ENV}=any-user");
        assert!(said.contains(&line), "{said}");
    }
}
