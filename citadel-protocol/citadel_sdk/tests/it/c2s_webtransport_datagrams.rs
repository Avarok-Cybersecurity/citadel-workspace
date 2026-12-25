#![cfg(not(target_family = "wasm"))]
//! A session over the server's WebTransport route carries its client-server datagram channel on
//! that WebTransport session's own datagrams, from the first datagram on.
//!
//! - Direct: the server terminates WebTransport, so the client's channel sends to the server's
//!   WebTransport port (not to a punched socket), and sealed datagrams cross it both ways. The
//!   run prints the loss it measured, in the first second of the session.
//! - Through the edge: the session's WebTransport ends at an edge that carries the stream on to
//!   a WebSocket-only server. The edge takes datagrams, the server holds none, so they must not
//!   be used: whatever channel the client gets (a punched one, or none) is not the edge's, and
//!   the session works.
//!
//! Controls: a server that never offers its datagrams fails the first test (the channel is
//! punched); a client that takes its session's datagrams unoffered fails the second.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::wt_datagrams::{measure, over_route, take_udp, udp_echo_server};
    use crate::common::wt_route::{closed_tcp_port, free_udp_port, routes_to, webtransport_listen};
    use citadel_io::tokio;
    use citadel_io::WebSocketEndpoint;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::{server_test_node, server_test_node_with_websocket};
    use futures::StreamExt;
    use std::sync::Arc;
    use std::time::Duration;

    /// Test load: one second of 1000-byte datagrams at one a millisecond.
    const COUNT: u32 = 1000;
    const LEN: usize = 1000;
    const PACE: Duration = Duration::from_millis(1);

    fn closed_ws() -> WebSocketEndpoint {
        WebSocketEndpoint::parse(&format!("ws://127.0.0.1:{}/acme", closed_tcp_port())).unwrap()
    }

    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn a_session_over_webtransport_carries_its_datagrams_on_the_session() {
        citadel_logging::setup_log();
        let wt_port = free_udp_port();
        let (server, _tcp) = server_test_node(udp_echo_server(), |builder| {
            let _ = builder
                .with_backend(BackendType::InMemory)
                .with_webtransport_listener(webtransport_listen(wt_port));
        });
        let routes = routes_to(Some(wt_port));
        over_route(
            server,
            closed_ws(),
            routes,
            UdpMode::Enabled,
            LinkManagerMode::Legacy,
            move |mut conn| async move {
                let udp = take_udp(&mut conn)
                    .await
                    .expect("no datagram channel arrived");
                let measured = measure(&mut conn, udp, COUNT, LEN, PACE).await?;
                eprintln!("[wt-datagrams] loopback, first second, no settle: {measured:?}");
                assert_eq!(
                    measured.remote.port(),
                    wt_port,
                    "the channel is not the WebTransport session's: {measured:?}"
                );
                // Loopback: nothing should be lost; the bound only keeps a loaded runner from failing it.
                assert!(measured.up * 10 >= COUNT * 9, "{measured:?}");
                assert!(measured.down * 10 >= measured.up * 9, "{measured:?}");
                conn.shutdown_kernel().await
            },
        )
        .await
        .expect("the session ran");
    }

    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn a_session_through_the_edge_does_not_take_the_edges_datagrams() {
        citadel_logging::setup_log();
        let ((server, _tcp), ws_addr) =
            server_test_node_with_websocket(udp_echo_server(), |builder| {
                let _ = builder.with_backend(BackendType::InMemory);
            });
        let behind =
            WebSocketEndpoint::parse(&format!("ws://127.0.0.1:{}/acme", ws_addr.port())).unwrap();
        let edge = WebEdge {
            listen: webtransport_listen(0),
            upstream: Arc::new(move |_authority: &str| Some(behind.clone())),
            max_sessions: 4,
            upstream_client: NativeClientConfig::accepting_any_certificate(),
            upstream_verification: CertVerification::SelfSignedAccepted,
        }
        .bind()
        .unwrap();
        let edge_port = edge.local_addr().unwrap().port();
        let _edge = tokio::spawn(edge.run());
        let routes = routes_to(Some(edge_port));
        over_route(
            server,
            closed_ws(),
            routes,
            UdpMode::Enabled,
            LinkManagerMode::Legacy,
            move |mut conn| async move {
                if let Some(udp) = take_udp(&mut conn).await {
                    let remote = udp.split().0.remote_addr();
                    assert_ne!(
                        remote.port(),
                        edge_port,
                        "the client took the edge's datagrams"
                    );
                }
                let (mut tx, mut rx) = conn.take_channel().expect("channel").split();
                tx.send(SecBuffer::from("over the edge")).await?;
                let echo = rx.next().await.expect("an echo");
                assert_eq!(echo.as_ref(), b"over the edge");
                conn.shutdown_kernel().await
            },
        )
        .await
        .expect("the session crossed the edge");
    }
}
