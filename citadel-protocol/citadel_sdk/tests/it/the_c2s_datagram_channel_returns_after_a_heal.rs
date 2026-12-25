#![cfg(not(target_family = "wasm"))]
//! Phase 0 of the VPN plan asked whether a session's client-server datagram channel comes back
//! after a managed link heals. A session signs in with UDP over the server's WebTransport route,
//! through a relay; its channel echoes. The relay then drops that flow silently, as a dead
//! network does, and the client heals the link over a new flow (`repath_session`). The channel
//! the application already holds must echo again, over the new session.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::wt_datagrams::{echoes, over_route, take_udp, udp_echo_server, PATIENCE};
    use crate::common::wt_relay::FlowRelay;
    use crate::common::wt_route::{closed_tcp_port, free_udp_port, routes_to, webtransport_listen};
    use citadel_io::tokio;
    use citadel_io::WebSocketEndpoint;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::{localhost_link_policy, managed, server_test_node, ManualClock};
    use futures::StreamExt;
    use std::net::SocketAddr;

    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn the_datagram_channel_returns_after_a_heal() {
        citadel_logging::setup_log();
        let wt_port = free_udp_port();
        let (server, _tcp) = server_test_node(udp_echo_server(), |builder| {
            let _ = builder
                .with_backend(BackendType::InMemory)
                .with_link_manager(managed(ManualClock::new()))
                .with_webtransport_listener(webtransport_listen(wt_port));
        });
        let relay = FlowRelay::start(SocketAddr::from(([127, 0, 0, 1], wt_port))).await;
        let routes = routes_to(Some(relay.addr.port()));
        let closed = closed_tcp_port();
        let endpoint = WebSocketEndpoint::parse(&format!("ws://127.0.0.1:{closed}/acme")).unwrap();
        let links = ManagedLinks::new(ManualClock::new(), localhost_link_policy()).unwrap();
        let mode = LinkManagerMode::Managed(links);
        over_route(
            server,
            endpoint,
            routes,
            UdpMode::Enabled,
            mode,
            move |mut conn| async move {
                let udp = take_udp(&mut conn)
                    .await
                    .expect("no datagram channel arrived");
                let (udp_tx, mut udp_rx) = udp.split();
                assert_eq!(udp_tx.remote_addr().port(), relay.addr.port());
                assert!(
                    echoes(&udp_tx, &mut udp_rx, b"before").await,
                    "no echo before the cut"
                );
                let (mut tx, mut rx) = conn.take_channel().expect("channel").split();
                let flows = relay.flow_count();
                relay.sever();
                assert!(conn.remote.repath_session(conn.cid).await?, "no heal");
                tx.send(SecBuffer::from("after")).await?;
                let echo = tokio::time::timeout(PATIENCE, rx.next()).await;
                assert_eq!(
                    echo.expect("no echo after the heal")
                        .expect("ended")
                        .as_ref(),
                    b"after"
                );
                assert!(
                    relay.flow_count() > flows,
                    "the heal did not dial a new flow"
                );
                assert!(
                    echoes(&udp_tx, &mut udp_rx, b"healed").await,
                    "the datagram channel did not come back after the heal"
                );
                conn.shutdown_kernel().await
            },
        )
        .await
        .expect("the session ran");
    }
}
