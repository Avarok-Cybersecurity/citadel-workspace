//! A bare-address dial races what the server advertised beside its own address (plan 18.3).
//! Both servers here are IPv4 loopback, so the test needs no IPv6 on the machine running it:
//! that the race orders the families is `family_race`'s.

use super::C2sEstablisher;
use crate::proto::misc::local_rebind::LocalRebinder;
use crate::proto::misc::native_io::{NativeClientConfig, NativeIO};
use crate::proto::misc::net::FirstPacket;
use citadel_io::{tokio, CertVerification, ProtocolIO};
use citadel_types::proto::NO_IPV6_HEAD_START;
use citadel_user::serialization::SyncIO;
use std::net::SocketAddr;
use std::sync::Arc;

/// A plain-TCP server that offers itself and holds the socket open.
async fn offering() -> (SocketAddr, tokio::task::JoinHandle<()>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let server = tokio::spawn(async move {
        let (stream, external_addr) = listener.accept().await.unwrap();
        let offer = FirstPacket::OrderedReliable { external_addr }
            .serialize_to_vector()
            .unwrap();
        let stream = crate::proto::misc::write_one_packet(stream, offer)
            .await
            .unwrap();
        std::future::pending::<()>().await;
        drop(stream);
    });
    (addr, server)
}

/// An address nothing listens on: bound, then released.
async fn closed() -> SocketAddr {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    listener.local_addr().unwrap()
}

async fn dial(server: SocketAddr, also: &[SocketAddr]) -> Result<SocketAddr, String> {
    let config = NativeClientConfig::new(Arc::new(
        citadel_wire::quic::insecure::rustls_client_config(),
    ));
    let path = C2sEstablisher::<NativeIO>::open_path(
        &config,
        CertVerification::SelfSignedAccepted,
        server,
        also,
        None,
        &LocalRebinder::new(),
        NO_IPV6_HEAD_START,
    )
    .await
    .map_err(|err| err.to_string())?;
    Ok(NativeIO::peer_addr(&path.stream).unwrap())
}

/// Control: dial `server` alone in `open_path` and the advertised address is never reached.
#[tokio::test]
async fn a_server_whose_own_address_is_gone_is_reached_at_an_address_it_advertised() {
    let (advertised, server) = offering().await;
    let gone = closed().await;
    assert_eq!(dial(gone, &[advertised]).await, Ok(advertised));
    server.abort();
}

#[tokio::test]
async fn a_server_that_advertised_nothing_is_dialled_at_its_address_alone() {
    let gone = closed().await;
    assert!(dial(gone, &[]).await.is_err());
}
