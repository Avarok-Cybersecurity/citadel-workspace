#![cfg(not(target_family = "wasm"))]
//! The VPN datagrams of a client-server connection come back after a managed link heals (the
//! datagram channel is replanted onto the new transport, `misc::udp_replant`). A session signs
//! in with UDP over the server's WebTransport route, through a relay, and its VPN ends
//! (`citadel_sdk::vpn::get_vpn_packets`) echo; the relay drops that flow silently, the client heals
//! onto a new flow, and the same VPN ends must echo again, both ways, without being taken again.

#[cfg(all(test, feature = "localhost-testing", feature = "vpn"))]
mod tests {
    use crate::common::wt_datagrams::{over_route, take_udp, UDP_WAIT};
    use crate::common::wt_relay::FlowRelay;
    use crate::common::wt_route::{closed_tcp_port, free_udp_port, routes_to, webtransport_listen};
    use bytes::BytesMut;
    use citadel_io::tokio;
    use citadel_io::WebSocketEndpoint;
    use citadel_sdk::prefabs::server::client_connect_listener::ClientConnectListenerKernel;
    use citadel_sdk::prelude::*;
    use citadel_sdk::test_common::{localhost_link_policy, managed, server_test_node, ManualClock};
    use citadel_sdk::vpn::{get_vpn_packets, Packet, PacketSink, PacketSource};
    use futures::{SinkExt, StreamExt};
    use std::net::SocketAddr;
    use std::time::Duration;

    /// Test bound: how long a VPN frame's echo is awaited, resending each `RESEND`.
    const PATIENCE: Duration = Duration::from_secs(15);
    const RESEND: Duration = Duration::from_millis(100);

    /// Echoes each session's VPN datagrams, and its reliable messages.
    fn vpn_echo_server() -> impl NetKernel<StackedRatchet> + 'static {
        ClientConnectListenerKernel::<_, _, StackedRatchet>::new(
            |mut connection: CitadelClientServerConnection<StackedRatchet>| async move {
                let (mut tx, mut rx) = connection.take_channel().unwrap().split();
                let rx_udp = connection.udp_channel_rx.take().expect("UDP was asked for");
                let mut udp = tokio::time::timeout(UDP_WAIT, rx_udp)
                    .await
                    .expect("no datagram channel")
                    .expect("dropped");
                let (mut vpn_in, mut vpn_out) = get_vpn_packets(&mut udp).expect("VPN ends");
                let echo = tokio::spawn(async move {
                    let _udp = udp;
                    while let Some(Ok(frame)) = vpn_in.next().await {
                        let _ = vpn_out.send(frame).await;
                    }
                });
                while let Some(msg) = rx.next().await {
                    tx.send(msg).await?;
                }
                echo.abort();
                Ok(())
            },
        )
    }

    /// Sends `text` as a VPN frame until its echo arrives, or [`PATIENCE`] passes.
    async fn echoes(
        out: &mut (impl PacketSink + ?Sized),
        inbound: &mut (impl PacketSource + ?Sized),
        text: &[u8],
    ) -> bool {
        let deadline = tokio::time::Instant::now() + PATIENCE;
        while tokio::time::Instant::now() < deadline {
            let _ = out.send(Packet(BytesMut::from(text))).await;
            if let Ok(Some(Ok(echo))) = tokio::time::timeout(RESEND, inbound.next()).await {
                if &echo.0[..] == text {
                    return true;
                }
            }
        }
        false
    }

    #[citadel_io::tokio::test(flavor = "multi_thread")]
    async fn the_vpn_datagrams_return_after_a_heal() {
        citadel_logging::setup_log();
        let wt_port = free_udp_port();
        let (server, _tcp) = server_test_node(vpn_echo_server(), |builder| {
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
        over_route(
            server,
            endpoint,
            routes,
            UdpMode::Enabled,
            LinkManagerMode::Managed(links),
            move |mut conn| async move {
                let mut udp = take_udp(&mut conn).await.expect("no datagram channel");
                let (mut vpn_in, mut vpn_out) = get_vpn_packets(&mut udp).expect("VPN ends");
                assert!(
                    echoes(&mut vpn_out, &mut vpn_in, b"before").await,
                    "no VPN echo before the cut"
                );
                let (mut tx, mut rx) = conn.take_channel().expect("channel").split();
                let flows = relay.flow_count();
                relay.sever();
                assert!(conn.remote.repath_session(conn.cid).await?, "no heal");
                tx.send(SecBuffer::from("after")).await?;
                let echo = tokio::time::timeout(PATIENCE, rx.next()).await;
                let echo = echo.expect("no echo after the heal").expect("ended");
                assert_eq!(echo.as_ref(), b"after");
                assert!(
                    relay.flow_count() > flows,
                    "the heal did not dial a new flow"
                );
                assert!(
                    echoes(&mut vpn_out, &mut vpn_in, b"healed").await,
                    "the VPN datagrams did not come back after the heal"
                );
                drop(udp);
                conn.shutdown_kernel().await
            },
        )
        .await
        .expect("the session ran");
    }
}
