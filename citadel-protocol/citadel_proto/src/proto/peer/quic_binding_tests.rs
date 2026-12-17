//! A P2P QUIC connection carries traffic only when both ends confirm the same two certificates.
//!
//! The connections are real QUIC over loopback, made by the helpers every P2P path uses; the
//! coordination stream is netbeam's test pair, standing in for the pair's sealed stream.

use super::*;
use crate::proto::link::p2p::direct::accept_one;
use crate::proto::misc::native_config::NativeP2PConfig;
use crate::proto::misc::native_connect::{p2p_connect_from_socket, p2p_listener_from_socket};
use citadel_io::tokio;
use citadel_io::tokio::net::UdpSocket;
use citadel_io::ServerMode;
use citadel_wire::quic::{insecure, PathLiveness, QuicServer};
use netbeam::sync::test_utils::create_streams_with_addrs;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

/// Far beyond a loopback handshake and exchange; far inside `P2P_STAGE_TIMEOUT`.
const BOUND: Duration = Duration::from_secs(10);
const BOUND_END: PeerProof = PeerProof::Certificates;
const OLD_END: PeerProof = PeerProof::PredatesCertificates;

fn liveness() -> PathLiveness {
    PathLiveness::new(Duration::from_secs(2), Duration::from_secs(10)).expect("valid liveness")
}

fn binding(proof: PeerProof) -> QuicBinding {
    QuicBinding::new(proof).unwrap_or_else(|err| panic!("identity: {err}"))
}

async fn socket() -> (UdpSocket, SocketAddr) {
    let socket = UdpSocket::bind("127.0.0.1:0").await.expect("bind");
    let addr = socket.local_addr().expect("addr");
    (socket, addr)
}

/// The endpoint's default config; every P2P dial passes its identity's config instead.
fn endpoint_tls() -> Arc<citadel_wire::exports::ClientConfig> {
    Arc::new(insecure::rustls_client_config())
}

/// A listener presenting `binding`'s identity, accepting on its own task.
async fn listen(
    binding: &QuicBinding,
) -> (tokio::task::JoinHandle<GenericNetworkStream>, SocketAddr) {
    let (socket, addr) = socket().await;
    let (listener, _) =
        p2p_listener_from_socket(socket, liveness(), addr, &binding.identity).expect("listener");
    let accepted = tokio::spawn(async move {
        accept_one(listener)
            .await
            .unwrap_or_else(|err| panic!("accept: {err}"))
    });
    (accepted, addr)
}

async fn dial(binding: &QuicBinding, to: SocketAddr) -> GenericNetworkStream {
    let (socket, _) = socket().await;
    p2p_connect_from_socket(
        socket,
        to,
        endpoint_tls(),
        &binding.identity,
        liveness(),
        Some(BOUND),
    )
    .await
    .expect("dialled")
}

/// A listener and a dialer, connected directly.
async fn connected(
    listening: &QuicBinding,
    dialling: &QuicBinding,
) -> (GenericNetworkStream, GenericNetworkStream) {
    let (accepted, addr) = listen(listening).await;
    let dialled = dial(dialling, addr).await;
    (accepted.await.expect("accept task"), dialled)
}

/// Both ends confirm at once, as both ends of an attempt do.
async fn confirm_both(
    listening: (&QuicBinding, &GenericNetworkStream),
    dialling: (&QuicBinding, &GenericNetworkStream),
) -> [Result<TransportBinding, StageFailure>; 2] {
    let (receiver, initiator) = create_streams_with_addrs().await;
    let (l, d) = tokio::time::timeout(
        BOUND,
        futures::future::join(
            listening.0.confirm(&receiver, listening.1),
            dialling.0.confirm(&initiator, dialling.1),
        ),
    )
    .await
    .expect("both ends decided");
    [l.map_err(|e| e.failure), d.map_err(|e| e.failure)]
}

const REFUSED: Result<TransportBinding, StageFailure> = Err(StageFailure::CertificateMismatch);

#[path = "quic_binding_tests_old_peers.rs"]
mod old_peers;

#[test]
fn only_mirrored_views_are_accepted() {
    let seen = Fingerprints {
        local: [1; 32],
        remote: [2; 32],
    };
    let mirror = Fingerprints {
        local: [2; 32],
        remote: [1; 32],
    };
    assert_eq!(judge(Some(seen), Some(mirror)), Ok(()));
    assert_eq!(
        judge(Some(seen), Some(seen)),
        Err(Refused::CertificatesDiffer)
    );
    assert_eq!(judge(None, Some(mirror)), Err(Refused::CertificatesMissing));
    assert_eq!(judge(Some(seen), None), Err(Refused::CertificatesMissing));
    for byte in [0, 31] {
        let mut altered = mirror;
        altered.remote[byte] ^= 1;
        assert_eq!(
            judge(Some(seen), Some(altered)),
            Err(Refused::CertificatesDiffer)
        );
        let mut altered = mirror;
        altered.local[byte] ^= 0x80;
        assert_eq!(
            judge(Some(seen), Some(altered)),
            Err(Refused::CertificatesDiffer)
        );
    }
}

#[tokio::test]
async fn a_direct_connection_is_bound_at_both_ends() {
    let (listening, dialling) = (binding(BOUND_END), binding(BOUND_END));
    let (accepted, dialled) = connected(&listening, &dialling).await;
    let outcome = confirm_both((&listening, &accepted), (&dialling, &dialled)).await;
    assert_eq!(outcome, [Ok(TransportBinding::Bound); 2]);
}

/// Terminates the dialer's connection with a certificate of its own, dials the listener with
/// another, and forwards the stream between them.
async fn interpose(to: SocketAddr) -> SocketAddr {
    let (front, back) = (binding(BOUND_END), binding(BOUND_END));
    let (accepted, addr) = listen(&front).await;
    tokio::spawn(async move {
        let dialled = dial(&back, to).await;
        let (
            GenericNetworkStream::P2P(mut a_tx, mut a_rx, _a, _ac, _),
            GenericNetworkStream::P2P(mut b_tx, mut b_rx, _b, _bc, _),
        ) = (accepted.await.expect("accept task"), dialled)
        else {
            panic!("P2P streams");
        };
        let _ = futures::future::join(
            tokio::io::copy(&mut a_rx, &mut b_tx),
            tokio::io::copy(&mut b_rx, &mut a_tx),
        )
        .await;
        drop((front, back));
    });
    addr
}

#[tokio::test]
async fn an_endpoint_between_the_peers_is_refused_by_both() {
    let (listening, dialling) = (binding(BOUND_END), binding(BOUND_END));
    let (accepted, addr) = listen(&listening).await;
    let in_between = interpose(addr).await;
    let dialled = dial(&dialling, in_between).await;
    let accepted = accepted.await.expect("accept task");
    let outcome = confirm_both((&listening, &accepted), (&dialling, &dialled)).await;
    assert_eq!(outcome, [REFUSED; 2]);
}

/// What the peer names arrives over the sealed stream; a view altered on the way (or a peer that
/// names other certificates) is refused. The honest view is the control.
#[tokio::test]
async fn a_view_altered_on_the_way_is_refused() {
    let alter: [fn(&mut Fingerprints); 3] = [
        |_| {},
        |view| view.local[0] ^= 1,
        |view| view.remote[31] ^= 1,
    ];
    for (n, alter) in alter.into_iter().enumerate() {
        let (listening, dialling) = (binding(BOUND_END), binding(BOUND_END));
        let (accepted, dialled) = connected(&listening, &dialling).await;
        let mut sent = Fingerprints {
            local: listening.identity.digest(),
            remote: dialling.identity.digest(),
        };
        alter(&mut sent);
        let (receiver, initiator) = create_streams_with_addrs().await;
        let lying = receiver.on(QUIC_CERT_BINDING);
        let (_, outcome) = tokio::time::timeout(
            BOUND,
            futures::future::join(
                lying.sync_exchange_payload(Some(sent)),
                dialling.confirm(&initiator, &dialled),
            ),
        )
        .await
        .expect("decided");
        let expected = match n {
            0 => Ok(TransportBinding::Bound),
            _ => REFUSED,
        };
        assert_eq!(outcome.map_err(|e| e.failure), expected, "case {n}");
        drop(accepted);
    }
}
