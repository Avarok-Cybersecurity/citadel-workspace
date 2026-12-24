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
use citadel_io::tokio;
use citadel_io::tokio::net::UdpSocket;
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
    head_start: Duration,
) -> DualStackUdpHolePuncher {
    let config = HolePunchConfig::new(&NatType::default(), peer, &[], mine).unwrap();
    let commit = AttemptCommit::new();
    DualStackUdpHolePuncher::new(
        app.node_type(),
        identity_for_tests(),
        config,
        app,
        commit,
        head_start,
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
            puncher(a, &[to_b_v6, b_v4], a_sockets, head_start),
            puncher(b, &[to_a_v6, a_v4], b_sockets, head_start)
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
            punched_families(HEAD_START, true).await,
            (true, true),
            "round {round}"
        );
    }
}

#[tokio::test]
async fn with_ipv6_closed_ipv4_still_connects() {
    assert_eq!(punched_families(HEAD_START, false).await, (false, false));
}
