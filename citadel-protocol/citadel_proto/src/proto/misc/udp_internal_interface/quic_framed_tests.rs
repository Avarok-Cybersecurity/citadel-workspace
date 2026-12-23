//! A framed route's datagrams over a real loopback QUIC connection: the channel byte on the way
//! out, the split on the way in, and an unframed route left exactly as it was.

use std::time::Duration;

use bytes::Bytes;
use citadel_io::tokio;
use citadel_io::tokio::net::UdpSocket;
use citadel_io::tokio::sync::mpsc;
use citadel_types::proto::volunteer::frame::{encode_tunnel, CHANNEL_UDP};
use citadel_wire::exports::Connection;
use citadel_wire::quic::{
    QuicClient, QuicEndpointConnector, QuicNode, QuicServer, SELF_SIGNED_DOMAIN,
};
use futures::{SinkExt, StreamExt};

use super::super::{DatagramCitadelSocket, QuicUdpSocketConnector};
use super::LinkDemux;

const BOUND: Duration = Duration::from_secs(5);

/// Both ends of a loopback QUIC connection, and what keeps their endpoints open.
pub(crate) struct Loopback {
    pub(crate) client: Connection,
    pub(crate) server: Connection,
    _endpoints: (QuicNode, QuicNode),
}

pub(crate) async fn loopback() -> Loopback {
    let server =
        QuicServer::new_self_signed(UdpSocket::bind("127.0.0.1:0").await.unwrap()).unwrap();
    let addr = server.endpoint.local_addr().unwrap();
    let accept = tokio::spawn(async move {
        let conn = server.endpoint.accept().await.unwrap().await.unwrap();
        (server, conn)
    });
    let client = QuicClient::new_no_verify(UdpSocket::bind("127.0.0.1:0").await.unwrap()).unwrap();
    let (conn, _tx, _rx) = client
        .connect_biconn(addr, SELF_SIGNED_DOMAIN)
        .await
        .unwrap();
    let (server, server_conn) = accept.await.unwrap();
    Loopback {
        client: conn,
        server: server_conn,
        _endpoints: (client, server),
    }
}

async fn local(test: impl std::future::Future<Output = ()>) {
    tokio::task::LocalSet::new().run_until(test).await
}

fn tunnel_frame(tid: u32, payload: &[u8]) -> Bytes {
    let mut frame = Vec::new();
    encode_tunnel(tid, payload, &mut frame);
    Bytes::from(frame)
}

#[tokio::test]
async fn a_framed_route_s_own_datagrams_carry_the_udp_channel_byte() {
    local(async {
        let l = loopback().await;
        let (tunnels, _rx) = mpsc::channel(8);
        let demux = LinkDemux::start(&l.client, tunnels);
        let conn = QuicUdpSocketConnector::framed(l.client.clone(), l.client_addr(), &demux);
        let (mut sink, _stream) = conn.into_split();
        sink.send(Bytes::from_static(b"hello")).await.unwrap();
        let got = tokio::time::timeout(BOUND, l.server.read_datagram())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(&got[..], &[&[CHANNEL_UDP][..], b"hello"].concat()[..]);
    })
    .await
}

#[tokio::test]
async fn a_framed_route_splits_what_arrives_by_channel() {
    local(async {
        let l = loopback().await;
        let (tunnels, mut tunnel_rx) = mpsc::channel(8);
        let demux = LinkDemux::start(&l.client, tunnels);
        let conn = QuicUdpSocketConnector::framed(l.client.clone(), l.client_addr(), &demux);
        let (_sink, mut stream) = conn.into_split();
        let frame = tunnel_frame(7, b"inner");
        l.server.send_datagram(Bytes::from_static(&[9, 9])).unwrap();
        l.server.send_datagram(frame.clone()).unwrap();
        l.server
            .send_datagram(Bytes::from_static(&[CHANNEL_UDP, b'u', b'p']))
            .unwrap();
        let udp = tokio::time::timeout(BOUND, stream.next()).await.unwrap();
        assert_eq!(
            &udp.unwrap().unwrap().0[..],
            b"up",
            "the channel byte is gone"
        );
        let tunnel = tokio::time::timeout(BOUND, tunnel_rx.recv()).await.unwrap();
        assert_eq!(tunnel.unwrap(), frame, "a tunnel frame goes on whole");
        assert!(
            tunnel_rx.try_recv().is_err(),
            "a malformed datagram goes nowhere"
        );
    })
    .await
}

#[tokio::test]
async fn a_framed_route_s_datagram_ceiling_leaves_room_for_the_channel_byte() {
    local(async {
        let l = loopback().await;
        let (tunnels, _rx) = mpsc::channel(8);
        let demux = LinkDemux::start(&l.client, tunnels);
        let plain = QuicUdpSocketConnector::new(l.client.clone(), l.client_addr());
        let framed = QuicUdpSocketConnector::framed(l.client.clone(), l.client_addr(), &demux);
        let plain = plain.max_datagram_len().unwrap();
        assert_eq!(framed.max_datagram_len().unwrap(), plain - 1);
    })
    .await
}

#[tokio::test]
async fn a_newer_connector_takes_the_udp_channel_from_an_older_one() {
    local(async {
        let l = loopback().await;
        let (tunnels, _rx) = mpsc::channel(8);
        let demux = LinkDemux::start(&l.client, tunnels);
        let old = QuicUdpSocketConnector::framed(l.client.clone(), l.client_addr(), &demux);
        let new = QuicUdpSocketConnector::framed(l.client.clone(), l.client_addr(), &demux);
        let ((_s1, mut old), (_s2, mut new)) = (old.into_split(), new.into_split());
        l.server
            .send_datagram(Bytes::from_static(&[CHANNEL_UDP, 1]))
            .unwrap();
        let got = tokio::time::timeout(BOUND, new.next()).await.unwrap();
        assert_eq!(&got.unwrap().unwrap().0[..], &[1]);
        let old_end = tokio::time::timeout(BOUND, old.next()).await.unwrap();
        assert!(old_end.is_none(), "the older connector's stream has ended");
    })
    .await
}

#[tokio::test]
async fn a_framed_route_s_stream_ends_when_its_connection_closes() {
    local(async {
        let l = loopback().await;
        let (tunnels, _rx) = mpsc::channel(8);
        let demux = LinkDemux::start(&l.client, tunnels);
        let conn = QuicUdpSocketConnector::framed(l.client.clone(), l.client_addr(), &demux);
        let (_sink, mut stream) = conn.into_split();
        l.server.close(0u32.into(), b"done");
        let end = tokio::time::timeout(BOUND, stream.next()).await.unwrap();
        assert!(end.is_none());
    })
    .await
}

#[tokio::test]
async fn an_unframed_route_is_untouched() {
    local(async {
        let l = loopback().await;
        let conn = QuicUdpSocketConnector::new(l.client.clone(), l.client_addr());
        let (mut sink, mut stream) = conn.into_split();
        let frame = tunnel_frame(7, b"inner");
        l.server.send_datagram(frame.clone()).unwrap();
        let got = tokio::time::timeout(BOUND, stream.next()).await.unwrap();
        assert_eq!(
            &got.unwrap().unwrap().0[..],
            &frame[..],
            "no demux on the way in"
        );
        sink.send(Bytes::from_static(b"raw")).await.unwrap();
        let out = tokio::time::timeout(BOUND, l.server.read_datagram())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(&out[..], b"raw", "no channel byte on the way out");
    })
    .await
}

impl Loopback {
    fn client_addr(&self) -> std::net::SocketAddr {
        "127.0.0.1:0".parse().unwrap()
    }
}
