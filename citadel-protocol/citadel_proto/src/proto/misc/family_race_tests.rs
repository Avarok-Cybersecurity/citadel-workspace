//! The family race on paused time, over dials whose outcome and timing each test chooses.

use super::dial_families;
use citadel_io::tokio;
use std::io;
use std::net::SocketAddr;
use std::time::Duration;

const HEAD_START: Duration = Duration::from_millis(250);
const V4_CONNECT: Duration = Duration::from_millis(10);

fn addr(text: &str) -> SocketAddr {
    text.parse().unwrap()
}

const V6: &str = "[2001:db8::1]:443";
const V4: &str = "192.0.2.1:443";

/// IPv6 behaves as `v6` says (`None`: it never answers, a black hole); IPv4 connects in 10 ms.
async fn dial(target: SocketAddr, v6: Option<Duration>) -> io::Result<SocketAddr> {
    match (target.is_ipv6(), v6) {
        (true, None) => std::future::pending().await,
        (true, Some(after)) => tokio::time::sleep(after).await,
        (false, _) => tokio::time::sleep(V4_CONNECT).await,
    }
    Ok(target)
}

async fn timed(v6: Option<Duration>) -> (SocketAddr, Duration) {
    let t0 = tokio::time::Instant::now();
    let addrs = [addr(V4), addr(V6)];
    let dialled = dial_families(&addrs, HEAD_START, |a| dial(a, v6));
    let (_, took) = tokio::time::timeout(Duration::from_secs(60), dialled)
        .await
        .expect("the dial waited on IPv6")
        .unwrap();
    (took, t0.elapsed())
}

#[tokio::test(start_paused = true)]
async fn a_black_holed_ipv6_costs_the_head_start_and_nothing_more() {
    let (taken, took) = timed(None).await;
    assert_eq!(taken, addr(V4));
    assert_eq!(took, HEAD_START + V4_CONNECT);
}

#[tokio::test(start_paused = true)]
async fn ipv6_that_answers_within_the_head_start_carries_the_session() {
    let (taken, took) = timed(Some(Duration::from_millis(40))).await;
    assert_eq!(taken, addr(V6));
    assert_eq!(took, Duration::from_millis(40));
}

#[tokio::test(start_paused = true)]
async fn a_refused_ipv6_starts_ipv4_at_once() {
    let t0 = tokio::time::Instant::now();
    let addrs = [addr(V6), addr(V4)];
    let refusing = |a: SocketAddr| async move {
        if a.is_ipv6() {
            return Err(io::Error::from(io::ErrorKind::ConnectionRefused));
        }
        tokio::time::sleep(V4_CONNECT).await;
        Ok(a)
    };
    let (_, taken) = dial_families(&addrs, HEAD_START, refusing).await.unwrap();
    assert_eq!((taken, t0.elapsed()), (addr(V4), V4_CONNECT));
}

#[tokio::test(start_paused = true)]
async fn one_family_alone_is_dialled_in_turn_without_waiting() {
    let t0 = tokio::time::Instant::now();
    let addrs = [addr("192.0.2.9:443"), addr(V4)];
    let first_refuses = |a: SocketAddr| async move {
        if a == addr("192.0.2.9:443") {
            return Err(io::Error::from(io::ErrorKind::ConnectionRefused));
        }
        tokio::time::sleep(V4_CONNECT).await;
        Ok(a)
    };
    let (_, taken) = dial_families(&addrs, HEAD_START, first_refuses)
        .await
        .unwrap();
    assert_eq!((taken, t0.elapsed()), (addr(V4), V4_CONNECT));
}

#[tokio::test(start_paused = true)]
async fn nothing_resolved_is_an_error() {
    let none: [SocketAddr; 0] = [];
    let result = dial_families(&none, HEAD_START, |a| dial(a, None)).await;
    assert_eq!(result.unwrap_err().kind(), io::ErrorKind::AddrNotAvailable);
}
