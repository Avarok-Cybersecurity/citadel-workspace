//! A measurement session (`/probe`): answered by the edge alone, never relayed to a workspace.

mod common;

use std::time::{Duration, Instant};

use common::{connect, edge, settings, workspace, HOST};

/// Waits until this path carries a datagram of `size` bytes, as QUIC's path MTU discovery finds.
async fn room_for(conn: &wtransport::Connection, size: usize) {
    let t0 = Instant::now();
    while conn.max_datagram_size().unwrap_or(0) < size {
        assert!(t0.elapsed() < Duration::from_secs(10), "no room for {size}");
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

/// Sends `size` bytes as a datagram until its echo comes back; the edge's side may still be
/// discovering the MTU, so the first few can be lost.
async fn datagram_echo(conn: &wtransport::Connection, size: usize) -> Vec<u8> {
    room_for(conn, size).await;
    let payload: Vec<u8> = (0..size).map(|i| (i % 253) as u8).collect();
    for _ in 0..50 {
        conn.send_datagram(payload.clone()).unwrap();
        if let Ok(Ok(echo)) =
            tokio::time::timeout(Duration::from_millis(200), conn.receive_datagram()).await
        {
            return echo.payload().to_vec();
        }
    }
    panic!("no echo of a {size}-byte datagram");
}

#[tokio::test(flavor = "current_thread")]
async fn a_probe_echoes_large_datagrams_and_a_stream_and_never_dials_a_workspace() {
    let ws = workspace().await;
    let (addr, shared) = edge(settings(ws.port, &[])).await;
    let conn = connect(addr, HOST, "/probe")
        .await
        .expect("the probe is answered");

    for size in [1200, 1400] {
        let payload: Vec<u8> = (0..size).map(|i| (i % 253) as u8).collect();
        assert_eq!(datagram_echo(&conn, size).await, payload, "{size} bytes");
    }

    let (mut send, mut recv) = conn.open_bi().await.unwrap().await.unwrap();
    let payload: Vec<u8> = (0..64 * 1024u32).map(|i| (i % 251) as u8).collect();
    send.write_all(&payload).await.unwrap();
    let mut got = vec![0u8; payload.len()];
    let mut filled = 0;
    while filled < got.len() {
        filled += recv.read(&mut got[filled..]).await.unwrap().unwrap();
    }
    assert_eq!(got, payload, "the stream's bytes come back in order");

    assert!(
        ws.seen.lock().unwrap().is_empty(),
        "a probe never reaches a workspace"
    );
    let text = shared.metrics.render(1);
    assert!(text.contains("edge_probes_total 1"), "{text}");
    assert!(text.contains("edge_sessions_relayed_total 0"), "{text}");
}

#[tokio::test(flavor = "current_thread")]
async fn a_probe_is_closed_at_its_time_cap() {
    let ws = workspace().await;
    let (addr, shared) = edge(settings(ws.port, &[("EDGE_PROBE_MAX_SECS", "1")])).await;
    let conn = connect(addr, HOST, "/probe").await.unwrap();
    let t0 = Instant::now();
    let closed = tokio::time::timeout(Duration::from_secs(10), conn.closed()).await;
    assert!(closed.is_ok(), "the edge closed the probe");
    let took = t0.elapsed();
    assert!(
        took >= Duration::from_millis(800) && took < Duration::from_secs(5),
        "closed after {took:?}"
    );
    assert!(shared
        .metrics
        .render(0)
        .contains("edge_sessions_ended_total{cause=\"capped\"} 1"));
}

#[tokio::test(flavor = "current_thread")]
async fn a_probe_on_another_host_is_refused() {
    let ws = workspace().await;
    let (addr, _) = edge(settings(ws.port, &[])).await;
    assert!(connect(addr, "turn2.wt.test", "/probe").await.is_err());
}
