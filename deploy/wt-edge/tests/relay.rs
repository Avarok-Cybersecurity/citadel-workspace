//! The edge end to end on loopback: a WebTransport client, the edge, a WebSocket workspace.
//! Each test names the negative control that makes it fail (see the module's last test too).

mod common;

use std::time::{Duration, Instant};

use common::{connect, edge, settings, workspace, EDGE_ID, HOST, ORIGIN, SECRET};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use wtransport::error::ConnectingError;

async fn echo(conn: &wtransport::Connection, payload: &[u8]) -> Vec<u8> {
    let (mut send, mut recv) = conn.open_bi().await.unwrap().await.unwrap();
    let reader = tokio::spawn(async move {
        let mut got = Vec::new();
        let mut buf = vec![0u8; 64 * 1024];
        while got.len() < 1 << 20 {
            match recv.read(&mut buf).await {
                Ok(Some(n)) => got.extend_from_slice(&buf[..n]),
                _ => break,
            }
            if got.len() >= EXPECTED.with(|e| *e.borrow()) {
                break;
            }
        }
        got
    });
    send.write_all(payload).await.unwrap();
    reader.await.unwrap()
}

thread_local! { static EXPECTED: std::cell::RefCell<usize> = const { std::cell::RefCell::new(0) }; }

#[tokio::test(flavor = "current_thread")]
async fn a_session_reaches_its_workspace_with_the_vouched_client_address_and_origin() {
    let ws = workspace().await;
    let (addr, _) = edge(settings(ws.port, &[])).await;
    let conn = connect(addr, HOST, "/t/acme")
        .await
        .expect("the edge relays acme");
    let payload: Vec<u8> = (0..1u32 << 20).map(|i| (i % 251) as u8).collect();
    EXPECTED.with(|e| *e.borrow_mut() = payload.len());
    assert_eq!(
        echo(&conn, &payload).await,
        payload,
        "1 MiB round trip, in order"
    );

    let seen = ws.seen.lock().unwrap().clone();
    assert_eq!(seen.len(), 1);
    assert_eq!(seen[0].path, "/acme", "the org fills the upstream template");
    assert_eq!(
        seen[0]
            .headers
            .get("x-citadel-edge-client-ip")
            .map(String::as_str),
        Some("127.0.0.1")
    );
    assert_eq!(
        seen[0].headers.get("x-citadel-edge-id").map(String::as_str),
        Some(EDGE_ID),
        "the workspace checks this relay's own secret"
    );
    assert_eq!(
        seen[0]
            .headers
            .get("x-citadel-edge-secret")
            .map(String::as_str),
        Some(SECRET)
    );
    assert_eq!(
        seen[0].headers.get("origin").map(String::as_str),
        Some(ORIGIN),
        "the page's origin is checked by the workspace"
    );
}

#[tokio::test(flavor = "current_thread")]
async fn another_host_or_a_path_outside_t_is_refused_and_never_dialled() {
    let ws = workspace().await;
    let (addr, shared) = edge(settings(ws.port, &[])).await;
    // `evil.example.wt.test` has two labels before the suffix: not a workspace name.
    // Another relay's name: this one's certificate does not name it and it relays nothing for it.
    let refused = connect(addr, "turn2.wt.test", "/t/acme").await;
    assert!(
        matches!(refused, Err(ConnectingError::SessionRejected)),
        "{refused:?}"
    );
    let refused = connect(addr, HOST, "/acme").await;
    assert!(
        matches!(refused, Err(ConnectingError::SessionRejected)),
        "{refused:?}"
    );
    assert!(ws.seen.lock().unwrap().is_empty(), "nothing was dialled");
    assert!(shared
        .metrics
        .render(0)
        .contains("edge_sessions_refused_total{reason=\"not_relayed\"} 2"));
}

#[tokio::test(flavor = "current_thread")]
async fn a_workspace_refusal_reaches_the_browser() {
    let ws = workspace().await;
    let (addr, shared) = edge(settings(ws.port, &[])).await;
    let refused = connect(addr, HOST, "/t/forbidden").await;
    assert!(
        matches!(refused, Err(ConnectingError::SessionRejected)),
        "{refused:?}"
    );
    assert!(shared
        .metrics
        .render(0)
        .contains("edge_sessions_refused_total{reason=\"upstream_refused\"} 1"));
}

#[tokio::test(flavor = "current_thread")]
async fn one_address_holds_at_most_its_share_of_sessions() {
    let ws = workspace().await;
    let (addr, shared) = edge(settings(ws.port, &[("EDGE_MAX_SESSIONS_PER_IP", "1")])).await;
    let first = connect(addr, HOST, "/t/acme")
        .await
        .expect("the first session is admitted");
    let second =
        tokio::time::timeout(Duration::from_secs(10), connect(addr, HOST, "/t/acme")).await;
    assert!(
        matches!(second, Ok(Err(_))),
        "the second is refused: {:?}",
        second.map(|r| r.map(|_| ()))
    );
    // A refused client retries its Initial, and each retry is refused and counted again.
    let text = shared.metrics.render(1);
    assert!(!text.contains("reason=\"per_ip_cap\"} 0"), "{text}");
    assert!(text.contains("reason=\"at_capacity\"} 0"), "{text}");
    drop(first);
}

#[tokio::test(flavor = "current_thread")]
async fn a_quiet_session_is_closed_at_the_idle_cap() {
    let ws = workspace().await;
    let overrides = [
        ("EDGE_IDLE_TIMEOUT_SECS", "2"),
        ("EDGE_UPSTREAM_PING_SECS", "1"),
    ];
    let (addr, shared) = edge(settings(ws.port, &overrides)).await;
    let conn = connect(addr, HOST, "/t/acme").await.unwrap();
    let (mut send, mut recv) = conn.open_bi().await.unwrap().await.unwrap();
    send.write_all(b"hi").await.unwrap();
    let mut buf = [0u8; 2];
    recv.read_exact(&mut buf).await.unwrap();
    let t0 = Instant::now();
    let mut rest = [0u8; 1];
    let ended = tokio::time::timeout(Duration::from_secs(10), recv.read(&mut rest)).await;
    assert!(
        matches!(ended, Ok(Ok(None) | Err(_))),
        "the edge closed the stream: {ended:?}"
    );
    let quiet = t0.elapsed();
    assert!(
        quiet >= Duration::from_millis(1500) && quiet < Duration::from_secs(6),
        "closed after {quiet:?}"
    );
    assert!(shared
        .metrics
        .render(0)
        .contains("edge_sessions_ended_total{cause=\"idle\"} 1"));
}

#[tokio::test(flavor = "current_thread")]
async fn a_session_is_paced_at_its_byte_rate() {
    let ws = workspace().await;
    let overrides = [
        ("EDGE_BYTES_PER_SECOND", "65536"),
        ("EDGE_BURST_BYTES", "16384"),
    ];
    let (addr, _) = edge(settings(ws.port, &overrides)).await;
    let conn = connect(addr, HOST, "/t/acme").await.unwrap();
    let payload = vec![7u8; 128 * 1024];
    EXPECTED.with(|e| *e.borrow_mut() = payload.len());
    let t0 = Instant::now();
    assert_eq!(echo(&conn, &payload).await.len(), payload.len());
    // 128 KiB at 64 KiB/s with a 16 KiB burst: at least ~1.75 s each way, the two overlapping.
    assert!(
        t0.elapsed() >= Duration::from_millis(1700),
        "took {:?}",
        t0.elapsed()
    );
}

#[tokio::test(flavor = "current_thread")]
async fn the_status_socket_answers_health_and_nothing_else_it_was_not_asked() {
    use tokio::net::TcpStream;
    let ws = workspace().await;
    let s = settings(ws.port, &[("EDGE_STATUS_LISTEN", "127.0.0.1:0")]);
    let tls = citadel_wt_edge::upstream::client_tls().unwrap();
    let bound = citadel_wt_edge::bind(s, tls).await.unwrap();
    let status = bound.status.local_addr().unwrap();
    tokio::spawn(citadel_wt_edge::status::serve(bound.status, bound.shared));
    for (path, want) in [
        ("/healthz", "200 OK"),
        ("/metrics", "200 OK"),
        ("/load", "200 OK"),
        ("/pair-usage", "200 OK"),
        ("/", "404"),
    ] {
        let mut tcp = TcpStream::connect(status).await.unwrap();
        tcp.write_all(format!("GET {path} HTTP/1.1\r\nhost: x\r\n\r\n").as_bytes())
            .await
            .unwrap();
        let mut reply = String::new();
        tcp.read_to_string(&mut reply).await.unwrap();
        assert!(
            reply.starts_with(&format!("HTTP/1.1 {want}")),
            "{path}: {reply}"
        );
        if path == "/load" {
            assert!(
                reply.ends_with(
                    "{\"active\":0,\"max\":8,\"refused_total\":0,\"pair_active\":0,\"pair_max\":4}"
                ),
                "{reply}"
            );
        }
    }
}
