#![cfg(not(target_family = "wasm"))]
//! A session's datagram channel through a heal that lands where no datagrams reach, and the heal
//! after it. The session signs in with UDP over the server's WebTransport route, through a relay,
//! and its channel rides the session's datagrams. The relay then drops that flow, and the client
//! heals through an edge to the server's WebSocket: no datagram reaches the server that way, so
//! the channel falls back to the reliable stream and goes on echoing. A second heal over the
//! direct route again finds datagrams, and the channel moves back onto them.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::wt_datagrams::{echoes, moved_onto, over_route, take_udp, udp_echo_server};
    use crate::common::wt_relay::FlowRelay;
    use crate::common::wt_route::{
        closed_tcp_port, free_udp_port, routes_via, webtransport_listen,
    };
    use citadel_io::tokio;
    use citadel_io::WebSocketEndpoint;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::{
        localhost_link_policy, managed, server_test_node_with_websocket, ManualClock,
    };
    use std::net::SocketAddr;
    use std::sync::atomic::{AtomicU16, Ordering};
    use std::sync::Arc;

    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn the_channel_rides_the_stream_through_the_edge_and_returns_to_datagrams() {
        citadel_logging::setup_log();
        let wt_port = free_udp_port();
        let ((server, _tcp), ws_addr) = server_test_node_with_websocket(udp_echo_server(), |b| {
            let _ = b
                .with_backend(BackendType::InMemory)
                .with_link_manager(managed(ManualClock::new()))
                .with_webtransport_listener(webtransport_listen(wt_port));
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
        let relay = FlowRelay::start(SocketAddr::from(([127, 0, 0, 1], wt_port))).await;
        let route = Arc::new(AtomicU16::new(relay.addr.port()));
        let routes = routes_via(route.clone());
        let closed = closed_tcp_port();
        let endpoint = WebSocketEndpoint::parse(&format!("ws://127.0.0.1:{closed}/acme")).unwrap();
        let links = ManagedLinks::new(ManualClock::new(), localhost_link_policy()).unwrap();
        let mode = LinkManagerMode::Managed(links);
        let body = move |mut conn: CitadelClientServerConnection<StackedRatchet>| async move {
            let udp = take_udp(&mut conn).await.expect("no datagram channel");
            let (tx, mut rx) = udp.split();
            assert_eq!(tx.carrier(), (DatagramCarrier::Link, 0));
            assert!(echoes(&tx, &mut rx, b"direct").await, "no echo at first");

            route.store(edge_port, Ordering::SeqCst);
            relay.sever();
            assert!(
                conn.remote.repath_session(conn.cid).await?,
                "no heal through the edge"
            );
            let (carrier, moves) = moved_onto(&tx, DatagramCarrier::Stream, 0).await;
            assert_eq!(
                carrier,
                DatagramCarrier::Stream,
                "not on the stream after the edge heal"
            );
            assert!(
                echoes(&tx, &mut rx, b"edge").await,
                "no echo through the edge"
            );

            route.store(relay.addr.port(), Ordering::SeqCst);
            assert!(conn.remote.repath_session(conn.cid).await?, "no heal back");
            let back = moved_onto(&tx, DatagramCarrier::Link, moves).await;
            assert_eq!(
                back.0,
                DatagramCarrier::Link,
                "never back on datagrams: {back:?}"
            );
            assert!(
                echoes(&tx, &mut rx, b"back").await,
                "no echo back on datagrams"
            );
            tx.room().await.expect("the moved channel still sends");
            conn.shutdown_kernel().await
        };
        over_route(server, endpoint, routes, UdpMode::Enabled, mode, body)
            .await
            .expect("the session ran");
    }
}
