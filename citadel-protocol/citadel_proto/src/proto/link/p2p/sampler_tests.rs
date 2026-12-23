//! The sampler reads the route's largest datagram from its live QUIC connection into the cell.

use citadel_io::tokio;
use citadel_io::tokio::net::UdpSocket;
use citadel_wire::quic::{QuicClient, QuicEndpointConnector, QuicServer, SELF_SIGNED_DOMAIN};
use std::time::Duration;

use super::sampler::{spawn, SAMPLE_EVERY};
use crate::proto::peer::p2p_path::{P2pPathCell, P2pRoute};
use crate::proto::peer::p2p_path_quality::RouteQuality;

async fn local(test: impl std::future::Future<Output = ()>) {
    tokio::task::LocalSet::new().run_until(test).await
}

#[tokio::test]
async fn the_sampler_reads_the_route_s_largest_datagram_from_its_connection() {
    local(async {
        let server =
            QuicServer::new_self_signed(UdpSocket::bind("127.0.0.1:0").await.unwrap()).unwrap();
        let addr = server.endpoint.local_addr().unwrap();
        let accept = tokio::spawn(async move {
            let conn = server.endpoint.accept().await.unwrap().await.unwrap();
            (server, conn)
        });
        let client =
            QuicClient::new_no_verify(UdpSocket::bind("127.0.0.1:0").await.unwrap()).unwrap();
        let (conn, _tx, _rx) = client
            .connect_biconn(addr, SELF_SIGNED_DOMAIN)
            .await
            .unwrap();
        let _server = accept.await.unwrap();
        let live = conn.max_datagram_size();
        assert!(
            live.is_some(),
            "a P2P route's QUIC connection carries datagrams"
        );

        let cell = P2pPathCell::server_relayed();
        let quality = RouteQuality {
            relay: Default::default(),
            rtt: None,
        };
        cell.set_attached(P2pRoute::Direct, quality);
        spawn(cell.clone(), conn.clone());
        assert_eq!(cell.max_datagram(), None);
        tokio::time::sleep(SAMPLE_EVERY + Duration::from_millis(500)).await;
        assert_eq!(cell.max_datagram(), conn.max_datagram_size());
        assert!(cell.max_datagram() >= live);
    })
    .await
}
