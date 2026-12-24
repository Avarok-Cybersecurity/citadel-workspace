//! A datagram pair's limits through a real edge: the fixed budget, the minter's rate, the wait,
//! idle and lifetime caps, and the pair pool.

mod common;

use std::time::{Duration, Instant};

use citadel_wt_edge::pair_pump::{close_code as code, PAIR_DATAGRAM_MAX};
use common::pair::{close_code, delivered, mint, next, numbered, path};
use common::{connect, edge, settings, workspace, EDGE_ID, HOST, SECRET};

const SHORT: Duration = Duration::from_millis(300);

fn dropped(text: &str, reason: &str, n: u32) -> bool {
    text.contains(&format!(
        "edge_pair_datagrams_dropped_total{{reason=\"{reason}\"}} {n}"
    ))
}

#[tokio::test(flavor = "current_thread")]
async fn a_datagram_over_the_fixed_budget_is_dropped_even_if_both_sessions_could_carry_it() {
    let ws = workspace().await;
    let (addr, shared) = edge(settings(ws.port, &[])).await;
    let a = connect(addr, HOST, &path(1, 0)).await.unwrap();
    let b = connect(addr, HOST, &path(1, 1)).await.unwrap();
    delivered(&a, &b, &numbered(1, PAIR_DATAGRAM_MAX)).await;
    assert!(a.max_datagram_size().unwrap() > PAIR_DATAGRAM_MAX);
    a.send_datagram(numbered(2, PAIR_DATAGRAM_MAX + 1)).unwrap();
    assert_eq!(next(&b, SHORT).await, None);
    assert!(dropped(&shared.pair_metrics.render(2), "too_large", 1));
}

#[tokio::test(flavor = "current_thread")]
async fn the_minters_rate_is_enforced_by_dropping_not_delaying() {
    let ws = workspace().await;
    let (addr, shared) = edge(settings(ws.port, &[])).await;
    // 1200 bytes a second: one full datagram of burst, then a trickle.
    let slow = format!("/p/{}", mint(SECRET, EDGE_ID, 1, 0, 60, 1200));
    let a = connect(addr, HOST, &slow).await.unwrap();
    let b = connect(addr, HOST, &path(1, 1)).await.unwrap();
    delivered(&b, &a, &numbered(9, 100)).await;
    tokio::time::sleep(Duration::from_millis(1100)).await;
    for n in 0..5 {
        a.send_datagram(numbered(n, 1000)).unwrap();
    }
    let t0 = Instant::now();
    assert_eq!(
        next(&b, Duration::from_secs(1)).await,
        Some(numbered(0, 1000))
    );
    assert!(
        t0.elapsed() < Duration::from_millis(500),
        "the first is not delayed"
    );
    assert_eq!(
        next(&b, Duration::from_secs(2)).await,
        None,
        "the rest are dropped"
    );
    assert!(dropped(&shared.pair_metrics.render(2), "over_rate", 4));
}

#[tokio::test(flavor = "current_thread")]
async fn a_side_left_alone_is_closed_after_the_wait_and_told_why() {
    let ws = workspace().await;
    let (addr, _) = edge(settings(ws.port, &[("EDGE_PAIR_WAIT_SECS", "1")])).await;
    let a = connect(addr, HOST, &path(1, 0)).await.unwrap();
    let t0 = Instant::now();
    assert_eq!(
        close_code(&a, Duration::from_secs(5)).await,
        Some(code::ALONE.into())
    );
    assert!(
        t0.elapsed() >= Duration::from_millis(800),
        "{:?}",
        t0.elapsed()
    );
}

#[tokio::test(flavor = "current_thread")]
async fn a_quiet_pair_is_closed_when_idle() {
    let ws = workspace().await;
    let (addr, _) = edge(settings(ws.port, &[("EDGE_PAIR_IDLE_SECS", "2")])).await;
    let a = connect(addr, HOST, &path(1, 0)).await.unwrap();
    let b = connect(addr, HOST, &path(1, 1)).await.unwrap();
    delivered(&a, &b, &numbered(1, 100)).await;
    let t0 = Instant::now();
    assert_eq!(
        close_code(&b, Duration::from_secs(6)).await,
        Some(code::IDLE.into())
    );
    assert!(
        t0.elapsed() >= Duration::from_millis(1500),
        "{:?}",
        t0.elapsed()
    );
}

#[tokio::test(flavor = "current_thread")]
async fn traffic_does_not_keep_a_side_past_its_lifetime() {
    let ws = workspace().await;
    let overrides = [("EDGE_PAIR_MAX_LIFETIME_SECS", "2")];
    let (addr, _) = edge(settings(ws.port, &overrides)).await;
    let a = connect(addr, HOST, &path(1, 0)).await.unwrap();
    let b = connect(addr, HOST, &path(1, 1)).await.unwrap();
    let busy = async {
        loop {
            let _ = a.send_datagram(numbered(1, 100));
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    };
    let ended = tokio::select! {
        ended = close_code(&a, Duration::from_secs(6)) => ended,
        () = busy => unreachable!(),
    };
    assert_eq!(ended, Some(code::LIFETIME.into()));
    drop(b);
}

#[tokio::test(flavor = "current_thread")]
async fn the_pair_pool_refuses_one_side_more() {
    let ws = workspace().await;
    let (addr, shared) = edge(settings(ws.port, &[("EDGE_MAX_PAIR_SESSIONS", "1")])).await;
    let _a = connect(addr, HOST, &path(1, 0)).await.unwrap();
    assert!(connect(addr, HOST, &path(1, 1)).await.is_err());
    let text = shared.metrics.render(0);
    assert!(
        text.contains("edge_sessions_refused_total{reason=\"pairs_full\"} 1"),
        "{text}"
    );
    assert!(
        connect(addr, HOST, "/probe").await.is_ok(),
        "other sessions still open"
    );
}
