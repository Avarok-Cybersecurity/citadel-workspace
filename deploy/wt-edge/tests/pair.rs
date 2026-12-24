//! Datagram pairs (`/p/<token>`): two members' sessions, relayed to each other only, through a
//! real edge, with no workspace.

mod common;

use std::time::Duration;

use citadel_wt_edge::pair_pump::{close_code as code, PAIR_DATAGRAM_MAX};
use common::pair::{close_code, delivered, mint, next, numbered, path, RATE};
use common::{connect, edge, settings, workspace, EDGE_ID, HOST, SECRET};

const SHORT: Duration = Duration::from_millis(300);

#[tokio::test(flavor = "current_thread")]
async fn two_sides_reach_each_other_and_nothing_reaches_a_workspace() {
    let ws = workspace().await;
    let (addr, shared) = edge(settings(ws.port, &[])).await;
    let a = connect(addr, HOST, &path(1, 0)).await.expect("side A");
    let b = connect(addr, HOST, &path(1, 1)).await.expect("side B");

    delivered(&a, &b, &numbered(1, 200)).await;
    delivered(&b, &a, &numbered(2, PAIR_DATAGRAM_MAX)).await;

    assert!(
        ws.seen.lock().unwrap().is_empty(),
        "no workspace is dialled"
    );
    let text = shared.pair_metrics.render(shared.pair_pool.active());
    assert!(text.contains("edge_pair_sides_active 2"), "{text}");
    assert!(text.contains("edge_pair_sides_seated_total 2"), "{text}");
}

#[tokio::test(flavor = "current_thread")]
async fn another_pairs_side_never_hears_this_pair() {
    let ws = workspace().await;
    let (addr, _) = edge(settings(ws.port, &[])).await;
    let a = connect(addr, HOST, &path(1, 0)).await.unwrap();
    let b = connect(addr, HOST, &path(1, 1)).await.unwrap();
    let other = connect(addr, HOST, &path(2, 1)).await.unwrap();
    delivered(&a, &b, &numbered(3, 100)).await;
    for n in 0..10 {
        a.send_datagram(numbered(n, 100)).unwrap();
    }
    assert_eq!(
        next(&other, SHORT).await,
        None,
        "pair 2 hears nothing of pair 1"
    );
}

#[tokio::test(flavor = "current_thread")]
async fn a_side_alone_drops_what_it_sends_and_counts_it() {
    let ws = workspace().await;
    let (addr, shared) = edge(settings(ws.port, &[])).await;
    let a = connect(addr, HOST, &path(1, 0)).await.unwrap();
    for n in 0..5 {
        a.send_datagram(numbered(n, 100)).unwrap();
    }
    tokio::time::sleep(SHORT).await;
    let text = shared.pair_metrics.render(0);
    assert!(
        text.contains("edge_pair_datagrams_dropped_total{reason=\"no_partner\"} 5"),
        "{text}"
    );
}

#[tokio::test(flavor = "current_thread")]
async fn the_newest_session_on_a_side_replaces_the_old_one_which_is_told() {
    let ws = workspace().await;
    let (addr, shared) = edge(settings(ws.port, &[])).await;
    let old = connect(addr, HOST, &path(1, 0)).await.unwrap();
    let b = connect(addr, HOST, &path(1, 1)).await.unwrap();
    delivered(&old, &b, &numbered(1, 100)).await;

    let new = connect(addr, HOST, &path(1, 0)).await.unwrap();
    assert_eq!(
        close_code(&old, Duration::from_secs(5)).await,
        Some(code::REPLACED.into())
    );
    delivered(&b, &new, &numbered(2, 100)).await;
    delivered(&new, &b, &numbered(3, 100)).await;
    tokio::time::sleep(SHORT).await;
    let text = shared.pair_metrics.render(shared.pair_pool.active());
    assert!(
        text.contains("edge_pair_sides_ended_total{cause=\"replaced\"} 1"),
        "{text}"
    );
    assert!(text.contains("edge_pair_sides_active 2"), "{text}");
}

#[tokio::test(flavor = "current_thread")]
async fn a_forged_another_relays_or_an_expired_token_is_refused() {
    let ws = workspace().await;
    let (addr, shared) = edge(settings(ws.port, &[])).await;
    let other = SECRET.replace('0', "1");
    for token in [
        mint(&other, EDGE_ID, 1, 0, 60, RATE),
        mint(SECRET, "turn2", 1, 0, 60, RATE),
        mint(SECRET, EDGE_ID, 1, 0, -1, RATE),
    ] {
        assert!(connect(addr, HOST, &format!("/p/{token}")).await.is_err());
    }
    let text = shared.metrics.render(0);
    assert!(
        text.contains("edge_sessions_refused_total{reason=\"pair_unauthorised\"} 3"),
        "{text}"
    );
    assert_eq!(shared.pair_pool.active(), 0);
}

#[tokio::test(flavor = "current_thread")]
async fn during_a_rotation_the_previous_secrets_tokens_are_accepted_and_only_then() {
    let ws = workspace().await;
    let previous = SECRET.replace('0', "1");
    let file = common::scratch().join("secret.previous");
    std::fs::write(&file, format!("{previous}\n")).unwrap();
    let file = file.to_string_lossy().into_owned();
    let (rotating, _) = edge(settings(ws.port, &[("EDGE_PREVIOUS_SECRET_FILE", &file)])).await;
    let (settled, _) = edge(settings(ws.port, &[])).await;
    let old = format!("/p/{}", mint(&previous, EDGE_ID, 1, 0, 60, RATE));
    let current = format!("/p/{}", mint(SECRET, EDGE_ID, 2, 0, 60, RATE));

    assert!(
        connect(rotating, HOST, &old).await.is_ok(),
        "previous secret, mid-rotation"
    );
    assert!(
        connect(rotating, HOST, &current).await.is_ok(),
        "current secret, mid-rotation"
    );
    assert!(
        connect(settled, HOST, &old).await.is_err(),
        "previous secret, no rotation"
    );
}
