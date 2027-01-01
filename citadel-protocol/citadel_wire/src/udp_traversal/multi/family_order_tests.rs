//! Punching prefers IPv6 (plan 18.4): where both families open, IPv6 carries the route, and
//! IPv4 still runs beside it. The IPv6 path here is the slower one -- each side reaches the
//! other's IPv6 socket through a relay that holds every datagram a while -- so only the head
//! start can make it win: with both families started at once, IPv4 is first every time.

use super::DualStackUdpHolePuncher;
use crate::nat_identification::NatType;
use crate::socket_helpers::get_udp_socket;
use crate::udp_traversal::attempt_commit::AttemptCommit;
use crate::udp_traversal::hole_punch_config::HolePunchConfig;
use crate::udp_traversal::linear::encrypted_config_container::identity_for_tests;
use crate::udp_traversal::punch_budget::PunchFamilies;
use citadel_io::tokio;
use citadel_io::tokio::net::UdpSocket;
use citadel_types::proto::Family;
use netbeam::sync::network_endpoint::NetworkEndpoint;
use netbeam::sync::subscription::Subscribable;
use netbeam::sync::test_utils::create_streams_with_addrs;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

/// How long the relay holds each datagram: the IPv6 path's handicap.
const RELAY_DELAY: Duration = Duration::from_millis(60);
/// Well above the IPv6 round trip through the relay (two holds each way).
const HEAD_START: Duration = Duration::from_millis(400);
/// A head start no stall of the machine outlasts, for a punch whose IPv6 opens and so never
/// waits it out: which family is first is then the head start's doing alone.
const UNRACED_HEAD_START: Duration = Duration::from_secs(20);
const IPV6_ONLY: PunchFamilies = PunchFamilies::Only(Family::V6);
const IPV4_ONLY: PunchFamilies = PunchFamilies::Only(Family::V4);

/// A one-client UDP relay on `[::1]` to `target`: what arrives from `target` goes to whoever
/// last wrote to the relay; anything else goes to `target`. Every datagram waits `RELAY_DELAY`.
async fn delaying_relay(target: SocketAddr) -> (SocketAddr, tokio::task::JoinHandle<()>) {
    let socket = Arc::new(UdpSocket::bind("[::1]:0").await.unwrap());
    let at = socket.local_addr().unwrap();
    let task = tokio::spawn(async move {
        let mut client: Option<SocketAddr> = None;
        let mut buf = vec![0u8; 2048];
        while let Ok((len, from)) = socket.recv_from(&mut buf).await {
            let to = match from == target {
                true => match client {
                    Some(client) => client,
                    None => continue,
                },
                false => {
                    client = Some(from);
                    target
                }
            };
            let (socket, bytes) = (socket.clone(), buf[..len].to_vec());
            tokio::spawn(async move {
                tokio::time::sleep(RELAY_DELAY).await;
                let _ = socket.send_to(&bytes, to).await;
            });
        }
    });
    (at, task)
}

fn side() -> Vec<UdpSocket> {
    vec![
        get_udp_socket("[::1]:0").unwrap(),
        get_udp_socket("127.0.0.1:0").unwrap(),
    ]
}

fn puncher(
    app: NetworkEndpoint,
    peer: &[SocketAddr],
    mine: Vec<UdpSocket>,
    families: PunchFamilies,
) -> DualStackUdpHolePuncher {
    let config = HolePunchConfig::new(&NatType::default(), peer, &[], mine).unwrap();
    let commit = AttemptCommit::new();
    DualStackUdpHolePuncher::new(
        app.node_type(),
        identity_for_tests(),
        config,
        app,
        commit,
        families,
        crate::udp_traversal::without_udp::ANSWER_WITHIN,
    )
    .unwrap()
}

/// The family each side's punched socket is bound to. With `ipv6_open` false, each side's IPv6
/// candidate is a socket that drops everything.
async fn punched_families(head_start: Duration, ipv6_open: bool) -> (bool, bool) {
    let (a, b) = create_streams_with_addrs().await;
    let (a_sockets, b_sockets) = (side(), side());
    let at = |s: &[UdpSocket], i: usize| s[i].local_addr().unwrap();
    let (a_v6, a_v4, b_v6, b_v4) = (
        at(&a_sockets, 0),
        at(&a_sockets, 1),
        at(&b_sockets, 0),
        at(&b_sockets, 1),
    );
    let black_hole = std::net::UdpSocket::bind("[::1]:0").unwrap();
    let closed = black_hole.local_addr().unwrap();
    let (to_b_v6, relay_b) = delaying_relay(if ipv6_open { b_v6 } else { closed }).await;
    let (to_a_v6, relay_a) = delaying_relay(if ipv6_open { a_v6 } else { closed }).await;
    let (res_a, res_b) = tokio::time::timeout(Duration::from_secs(30), async {
        tokio::join!(
            puncher(
                a,
                &[to_b_v6, b_v4],
                a_sockets,
                PunchFamilies::Both {
                    ipv4_after: head_start
                }
            ),
            puncher(
                b,
                &[to_a_v6, a_v4],
                b_sockets,
                PunchFamilies::Both {
                    ipv4_after: head_start
                }
            )
        )
    })
    .await
    .expect("the punch did not finish");
    relay_a.abort();
    relay_b.abort();
    let (sock_a, sock_b) = (res_a.unwrap(), res_b.unwrap());
    (
        sock_a.local_addr().unwrap().is_ipv6(),
        sock_b.local_addr().unwrap().is_ipv6(),
    )
}

#[tokio::test]
async fn where_both_families_open_ipv6_carries_the_route() {
    for round in 0..3 {
        assert_eq!(
            punched_families(UNRACED_HEAD_START, true).await,
            (true, true),
            "round {round}"
        );
    }
}

#[tokio::test]
async fn with_ipv6_closed_ipv4_still_connects() {
    assert_eq!(punched_families(HEAD_START, false).await, (false, false));
}

/// An IPv6-only punch (the move of a direct route on IPv4 onto IPv6) never takes IPv4: with IPv6
/// closed it does not connect, where an ordinary punch connects over IPv4 (above).
#[tokio::test]
async fn an_ipv6_only_punch_never_takes_ipv4() {
    let (a, b) = create_streams_with_addrs().await;
    let (a_sockets, b_sockets) = (side(), side());
    let (a_v4, b_v4) = (
        a_sockets[1].local_addr().unwrap(),
        b_sockets[1].local_addr().unwrap(),
    );
    let black_hole = std::net::UdpSocket::bind("[::1]:0").unwrap();
    let closed = black_hole.local_addr().unwrap();
    let punch = async {
        tokio::join!(
            puncher(a, &[closed, b_v4], a_sockets, IPV6_ONLY),
            puncher(b, &[closed, a_v4], b_sockets, IPV6_ONLY)
        )
    };
    let finished = tokio::time::timeout(Duration::from_secs(3), punch).await;
    assert!(finished.is_err(), "an IPv6-only punch connected over IPv4");
}

/// With no IPv6 socket to punch from, an IPv6-only punch fails at once instead of waiting out
/// its attempt.
#[tokio::test]
async fn an_ipv6_only_punch_without_ipv6_fails_at_once() {
    let (a, _b) = create_streams_with_addrs().await;
    let peer = ["127.0.0.1:41000".parse::<SocketAddr>().unwrap()];
    let mine = vec![get_udp_socket("127.0.0.1:0").unwrap()];
    let config = HolePunchConfig::new(&NatType::default(), &peer, &[], mine).unwrap();
    let node_type = a.node_type();
    let made = DualStackUdpHolePuncher::new(
        node_type,
        identity_for_tests(),
        config,
        a,
        AttemptCommit::new(),
        IPV6_ONLY,
        crate::udp_traversal::without_udp::ANSWER_WITHIN,
    );
    assert!(made.is_err());
}

/// A pair holding IPv6 back punches IPv4 alone: with IPv4 closed it does not connect, though
/// IPv6 is open.
#[tokio::test]
async fn an_ipv4_only_punch_never_takes_ipv6() {
    let (a, b) = create_streams_with_addrs().await;
    let (a_sockets, b_sockets) = (side(), side());
    let (a_v6, b_v6) = (
        a_sockets[0].local_addr().unwrap(),
        b_sockets[0].local_addr().unwrap(),
    );
    let black_hole = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
    let closed = black_hole.local_addr().unwrap();
    let punch = async {
        tokio::join!(
            puncher(a, &[b_v6, closed], a_sockets, IPV4_ONLY),
            puncher(b, &[a_v6, closed], b_sockets, IPV4_ONLY)
        )
    };
    let finished = tokio::time::timeout(Duration::from_secs(3), punch).await;
    assert!(finished.is_err(), "an IPv4-only punch connected over IPv6");
}
