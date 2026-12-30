//! Real QUIC over a link of which one direction can be cut, as when a device's packets leave from
//! an address its peer does not know while its peer's still reach it.

use super::*;
use bytes::Bytes;
use citadel_io::tokio;
use citadel_io::tokio::net::UdpSocket;
use citadel_wire::quic::SELF_SIGNED_DOMAIN;
use citadel_wire::quic::{QuicClient, QuicEndpointConnector, QuicEndpointListener, QuicServer};
use std::net::SocketAddr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

async fn socket() -> UdpSocket {
    UdpSocket::bind("127.0.0.1:0").await.unwrap()
}

/// Passes packets between a client and `server`; none from the client once `cut` is set.
async fn link(server: SocketAddr, cut: Arc<AtomicBool>) -> SocketAddr {
    let (near, far) = (socket().await, socket().await);
    let addr = near.local_addr().unwrap();
    tokio::spawn(async move {
        let (mut out, mut back) = ([0u8; 2048], [0u8; 2048]);
        let mut client = None;
        loop {
            tokio::select! {
                Ok((n, from)) = near.recv_from(&mut out) => {
                    client = Some(from);
                    if !cut.load(Ordering::SeqCst) {
                        far.send_to(&out[..n], server).await.unwrap();
                    }
                }
                Ok((n, _)) = far.recv_from(&mut back) => {
                    near.send_to(&back[..n], client.unwrap()).await.unwrap();
                }
            }
        }
    });
    addr
}

/// A call's media: a packet each 20 ms.
fn talk(conn: Connection) {
    tokio::spawn(async move {
        while conn.send_datagram(Bytes::from_static(&[7; 160])).is_ok() {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    });
}

#[tokio::test(flavor = "multi_thread")]
async fn a_route_that_still_carries_only_what_the_peer_sends_is_dead() {
    let mut server = QuicServer::new_self_signed(socket().await).unwrap();
    let cut = Arc::new(AtomicBool::new(false));
    let addr = link(server.endpoint.local_addr().unwrap(), cut.clone()).await;
    let client = QuicClient::new_no_verify(socket().await).unwrap();
    let dial = async {
        let (conn, mut tx, rx) = client
            .connect_biconn(addr, SELF_SIGNED_DOMAIN)
            .await
            .unwrap();
        tx.write_all(&[1]).await.unwrap();
        (conn, tx, rx)
    };
    let (theirs, ours) = tokio::join!(server.next_connection(), dial);
    let (theirs, ours) = (theirs.unwrap(), ours);
    talk(theirs.0.clone());
    talk(ours.0.clone());
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert!(
        !is_dead(|| Answers::of(&ours.0), ours.0.rtt()).await,
        "it works both ways"
    );

    cut.store(true, Ordering::SeqCst);
    assert!(is_dead(|| Answers::of(&ours.0), ours.0.rtt()).await);
}
