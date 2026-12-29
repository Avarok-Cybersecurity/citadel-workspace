//! A WebTransport session's datagrams, taken from the stream a C2S link runs on: they carry
//! datagrams both ways beside the stream, outlive the stream they were taken from, refuse an
//! oversized datagram by name, and are not offered by a session, or a stream, without them.

use super::{DatagramCitadelSocket, UdpSplittableTypes};
use crate::proto::misc::native_io::NativeIO;
use crate::proto::misc::net::GenericNetworkStream;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::misc::stream_conformance::Connect;
use crate::proto::misc::stream_conformance_tests::{
    accept_one, run, webtransport_listener, TEST_TIMINGS,
};
use bytes::Bytes;
use citadel_io::tokio::io::{AsyncReadExt, AsyncWriteExt};
use citadel_io::ErrorCode;
use futures::{Sink, SinkExt, StreamExt};
use std::collections::BTreeSet;
use std::time::Duration;

/// Test bound: a datagram that never arrives fails the test instead of hanging it.
const PATIENCE: Duration = Duration::from_secs(10);

fn datagram(i: u8) -> Bytes {
    Bytes::from(vec![i; 1 + i as usize * 7])
}

fn datagrams_of(stream: &GenericNetworkStream) -> UdpSplittableTypes {
    let socket = NativeIO::session_datagrams(stream).expect("the session takes datagrams");
    UdpSplittableTypes::WebTransport(socket)
}

/// Sends 64 datagrams from `from` and checks `to` receives each of them, in any order.
async fn carries(from: UdpSplittableTypes, to: UdpSplittableTypes) {
    let (mut sender, _) = from.into_split();
    let (_, mut receiver) = to.into_split();
    let sent: BTreeSet<Vec<u8>> = (0..64u8).map(|i| datagram(i).to_vec()).collect();
    for i in 0..64u8 {
        sender.feed(datagram(i)).await.unwrap();
    }
    sender.flush().await.unwrap();
    let mut got = BTreeSet::new();
    while got.len() < sent.len() {
        let next = citadel_io::time::timeout(PATIENCE, receiver.next()).await;
        let (packet, _) = next.expect("a datagram was lost").unwrap().unwrap();
        got.insert(packet.to_vec());
    }
    assert_eq!(got, sent);
}

#[test]
fn webtransport_datagrams_carry_datagrams_both_ways_beside_the_stream() {
    run(async {
        let mut wt = webtransport_listener();
        let (mut client, mut server) = wt.connect().await;
        let (up_from, up_to) = (datagrams_of(&client), datagrams_of(&server));
        let (down_from, down_to) = (datagrams_of(&server), datagrams_of(&client));
        assert!(!up_from.needs_manual_ka(), "QUIC keeps its own path alive");
        assert!(up_from.max_datagram_len().unwrap() >= 1000);
        assert_eq!(
            up_from.peer_addr().send_address.port(),
            server.local_addr().unwrap().port()
        );
        assert_eq!(up_from.local_addr().unwrap(), client.local_addr().unwrap());
        carries(up_from, up_to).await;
        carries(down_from, down_to).await;
        client.write_all(b"the stream still carries").await.unwrap();
        client.flush().await.unwrap();
        let mut read = [0u8; 24];
        server.read_exact(&mut read).await.unwrap();
        assert_eq!(&read, b"the stream still carries");
    });
}

#[test]
fn the_datagrams_outlive_the_stream_they_were_taken_from() {
    run(async {
        let mut wt = webtransport_listener();
        let (client, server) = wt.connect().await;
        let (up_from, up_to) = (datagrams_of(&client), datagrams_of(&server));
        let (down_from, down_to) = (datagrams_of(&server), datagrams_of(&client));
        drop((client, server));
        carries(up_from, up_to).await;
        carries(down_from, down_to).await;
    });
}

#[test]
fn an_oversized_datagram_is_refused_by_name() {
    run(async {
        let mut wt = webtransport_listener();
        let (client, _server) = wt.connect().await;
        let socket = datagrams_of(&client);
        let max = socket.max_datagram_len().unwrap();
        let (mut sender, _) = socket.into_split();
        let err = std::pin::Pin::new(&mut sender)
            .start_send(Bytes::from(vec![0u8; max + 1]))
            .expect_err("a datagram over the session's ceiling was sent");
        assert_eq!(err.code(), ErrorCode::UdpDatagramTooLarge);
        sender.send(Bytes::from(vec![0u8; max])).await.unwrap();
    });
}

#[test]
fn a_websocket_stream_has_no_session_datagrams() {
    run(async {
        let mut ws = crate::proto::misc::stream_conformance_tests::websocket_listener().await;
        let (client, server) = ws.connect().await;
        assert!(NativeIO::session_datagrams(&client).is_none());
        assert!(NativeIO::session_datagrams(&server).is_none());
    });
}

/// A client whose QUIC transport takes no datagrams: its server's session has none to offer.
#[test]
fn a_session_whose_client_takes_no_datagrams_offers_none() {
    run(async {
        let mut wt = webtransport_listener();
        let mut transport = wtransport::quinn::TransportConfig::default();
        transport.datagram_receive_buffer_size(None);
        transport.keep_alive_interval(Some(TEST_TIMINGS.keep_alive));
        let any = crate::proto::misc::native_io::NativeClientConfig::accepting_any_certificate();
        let mut tls = (*any.config).clone();
        tls.alpn_protocols = vec![b"h3".to_vec()];
        let mut config = wtransport::ClientConfig::builder()
            .with_bind_address((std::net::Ipv4Addr::LOCALHOST, 0).into())
            .with_custom_tls(tls)
            .build();
        config
            .quic_config_mut()
            .transport_config(std::sync::Arc::new(transport));
        let client = wtransport::Endpoint::client(config).unwrap();
        let dial = async {
            let connection = client.connect(wt.endpoint.as_str()).await.unwrap();
            let opening = connection.open_bi().await.unwrap();
            let pair = opening.await.unwrap();
            (connection, pair)
        };
        let (_dialed, server) = citadel_io::tokio::join!(dial, accept_one(&mut wt.listener));
        assert!(
            NativeIO::session_datagrams(&server).is_none(),
            "a session whose client takes no datagrams was given a datagram socket"
        );
    });
}
