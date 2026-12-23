//! The TURN listener gives up when the dialler would: a ready listener that is never dialled
//! fails its handshake within the window, not at the end of the stage.
use super::*;
use crate::proto::misc::native_connect::p2p_listener_from_socket;
use crate::proto::peer::p2p_outcome::StageFailure;
use citadel_io::tokio;
use citadel_io::tokio::net::UdpSocket;
use citadel_wire::quic::PathLiveness;

#[tokio::test]
async fn a_relayed_listener_with_no_dial_fails_within_the_handshake_window() {
    let socket = UdpSocket::bind("127.0.0.1:0").await.expect("bind");
    let addr = socket.local_addr().expect("addr");
    let liveness = PathLiveness::new(Duration::from_secs(2), Duration::from_secs(60)).unwrap();
    let identity = citadel_wire::quic::QuicIdentity::generate().expect("identity");
    let (listener, _) = p2p_listener_from_socket(socket, liveness, addr, &identity).unwrap();
    let started = citadel_io::time::Instant::now();
    let outcome = citadel_io::time::timeout(RELAYED_HANDSHAKE_WINDOW * 3, accept_relayed(listener))
        .await
        .expect("the relayed listener waited past the dialler's handshake window");
    let Err(err) = outcome else {
        panic!("no dial came, yet a connection was accepted");
    };
    assert_eq!(err.failure, StageFailure::HandshakeFailed);
    assert!(started.elapsed() >= RELAYED_HANDSHAKE_WINDOW);
}
