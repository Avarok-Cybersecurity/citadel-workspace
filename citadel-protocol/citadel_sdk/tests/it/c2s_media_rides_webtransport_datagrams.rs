#![cfg(not(target_family = "wasm"))]
//! A call that crosses the server over a WebTransport link rides that session's datagrams: with
//! UDP asked for, both ends' media endpoints come up unreliable; without it, both reliable. The
//! datagram channel under the unreliable one is the WebTransport session's
//! (`c2s_webtransport_datagrams`); here only the media layer's choice is asked.

#[cfg(all(test, feature = "localhost-testing"))]
mod tests {
    use crate::common::media::test_media_config;
    use crate::common::wt_datagrams::over_route;
    use crate::common::wt_route::{closed_tcp_port, free_udp_port, routes_to, webtransport_listen};
    use citadel_io::tokio;
    use citadel_io::WebSocketEndpoint;
    use citadel_sdk::media::{MediaEndpoint, MediaEvent, MediaTransportKind};
    use citadel_sdk::prefabs::server::client_connect_listener::ClientConnectListenerKernel;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::server_test_node;
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    type Seen = Arc<Mutex<Option<MediaTransportKind>>>;

    /// Test bound: how long the server's endpoint is given to come up after the client's.
    const PATIENCE: Duration = Duration::from_secs(10);

    fn media_server(seen: Seen) -> impl NetKernel<StackedRatchet> + 'static {
        ClientConnectListenerKernel::<_, _, StackedRatchet>::new(move |mut connection| {
            let seen = seen.clone();
            async move {
                let endpoint =
                    MediaEndpoint::from_c2s(&mut connection, test_media_config()).await?;
                *seen.lock().unwrap() = Some(endpoint.kind());
                let (_tx, mut rx) = endpoint.split();
                while !matches!(rx.next_event().await, MediaEvent::Closed) {}
                Ok(())
            }
        })
    }

    async fn kinds(udp_mode: UdpMode) -> (MediaTransportKind, MediaTransportKind) {
        citadel_logging::setup_log();
        let wt_port = free_udp_port();
        let seen: Seen = Arc::default();
        let (server, _tcp) = server_test_node(media_server(seen.clone()), |builder| {
            let _ = builder
                .with_backend(BackendType::InMemory)
                .with_webtransport_listener(webtransport_listen(wt_port));
        });
        let closed = closed_tcp_port();
        let endpoint = WebSocketEndpoint::parse(&format!("ws://127.0.0.1:{closed}/acme")).unwrap();
        let client: Seen = Arc::default();
        let recorded = client.clone();
        let (server_seen, links) = (seen.clone(), LinkManagerMode::Legacy);
        over_route(
            server,
            endpoint,
            routes_to(Some(wt_port)),
            udp_mode,
            links,
            move |mut conn| async move {
                let endpoint = MediaEndpoint::from_c2s(&mut conn, test_media_config()).await?;
                *recorded.lock().unwrap() = Some(endpoint.kind());
                let deadline = tokio::time::Instant::now() + PATIENCE;
                while server_seen.lock().unwrap().is_none()
                    && tokio::time::Instant::now() < deadline
                {
                    tokio::time::sleep(Duration::from_millis(20)).await;
                }
                conn.shutdown_kernel().await
            },
        )
        .await
        .expect("the session ran");
        let client = client.lock().unwrap().expect("the client's endpoint");
        let server = seen.lock().unwrap().expect("the server's endpoint");
        (client, server)
    }

    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn media_over_a_webtransport_link_rides_its_datagrams() {
        let both = kinds(UdpMode::Enabled).await;
        let unreliable = MediaTransportKind::Unreliable;
        assert_eq!(both, (unreliable, unreliable));
    }

    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn media_over_a_webtransport_link_without_udp_is_reliable() {
        let both = kinds(UdpMode::Disabled).await;
        let reliable = MediaTransportKind::Reliable;
        assert_eq!(both, (reliable, reliable));
    }
}
