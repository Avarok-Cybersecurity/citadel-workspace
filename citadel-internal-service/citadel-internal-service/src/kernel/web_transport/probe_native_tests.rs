//! The native prober against a real WebTransport echo edge on loopback (a self-signed
//! certificate pinned by its hash, as plan D4 allows), and against a port nothing listens on.

use super::measure::{judge, ProbeStage};
use super::probe_native::NativeProber;
use super::{WebTransportProber, WebTransportRoute, WebTransportTrust};
use base64::Engine;
use std::net::SocketAddr;
use std::sync::Arc;
use wtransport::endpoint::IncomingSessionFuture;
use wtransport::{quinn, Identity, ServerConfig};

/// An edge that echoes the bytes of every stream and every datagram, as deploy/wt-edge's
/// `/probe` does. `echo_datagrams: false` drops them instead, to prove loss is measured. It
/// accepts on its own QUIC endpoint, so the loop ends when the endpoint closes, where
/// wtransport's `Endpoint::accept` panics (webtransport/endpoint.rs in the connector says why).
async fn edge(echo_datagrams: bool) -> (SocketAddr, String) {
    let identity = Identity::self_signed(["localhost"]).unwrap();
    let hash = identity.certificate_chain().as_slice()[0].hash();
    let pin = base64::engine::general_purpose::STANDARD.encode(hash.as_ref());
    let loopback: SocketAddr = "127.0.0.1:0".parse().unwrap();
    let config = ServerConfig::builder()
        .with_bind_address(loopback)
        .with_identity(identity)
        .build();
    // The SDK turns on wtransport's "quinn" feature, which re-exports the QUIC crate it uses.
    let endpoint = quinn::Endpoint::new(
        config.quic_endpoint_config().clone(),
        Some(config.quic_config().clone()),
        std::net::UdpSocket::bind(loopback).unwrap(),
        Arc::new(quinn::TokioRuntime),
    )
    .unwrap();
    let address = endpoint.local_addr().unwrap();
    tokio::spawn(async move {
        while let Some(incoming) = endpoint.accept().await {
            let Ok(request) = IncomingSessionFuture::with_quic_incoming(incoming).await else {
                continue;
            };
            let Ok(connection) = request.accept().await else {
                continue;
            };
            tokio::spawn(async move {
                let datagrams = connection.clone();
                tokio::spawn(async move {
                    while let Ok(d) = datagrams.receive_datagram().await {
                        if echo_datagrams {
                            let _ = datagrams.send_datagram(d.payload());
                        }
                    }
                });
                while let Ok((mut send, mut recv)) = connection.accept_bi().await {
                    let mut buffer = [0u8; 4096];
                    while let Ok(Some(n)) = recv.read(&mut buffer).await {
                        if send.write_all(&buffer[..n]).await.is_err() {
                            break;
                        }
                    }
                }
            });
        }
    });
    (address, pin)
}

fn route_to(address: SocketAddr, pin: String) -> WebTransportRoute {
    WebTransportRoute {
        relay_id: "local".into(),
        relay_host: "local.test".into(),
        url: format!("https://127.0.0.1:{}/t/acme", address.port()),
        probe_url: format!("https://127.0.0.1:{}/probe", address.port()),
        trust: WebTransportTrust::CertificateHashes(vec![pin]),
        label: "Loopback edge".into(),
        region: "Here".into(),
        country: "US".into(),
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_real_edge_is_measured_dial_round_trip_and_no_loss() {
    let (address, pin) = edge(true).await;
    let outcome = NativeProber.probe(route_to(address, pin)).await;
    let measured = judge(&outcome).expect("a working edge is a path");
    assert_eq!(measured.samples, 5);
    assert_eq!(measured.loss_pct, Some(0.0));
    assert!(measured.dial_ms > 0.0 && measured.rtt_ms > 0.0);
}

/// Negative control of the loss figure: the same edge with its datagram echo off is judged
/// unusable, so a passing loss of zero above is measured, not assumed.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_edge_that_drops_every_datagram_is_not_a_path() {
    let (address, pin) = edge(false).await;
    let outcome = NativeProber.probe(route_to(address, pin)).await;
    let samples = outcome.as_ref().expect("the session itself opened");
    assert_eq!((samples.datagrams_sent, samples.datagrams_echoed), (20, 0));
    let failure = judge(&outcome).unwrap_err();
    assert_eq!(failure.stage, ProbeStage::Echo);
}

/// The pin is checked: a hash of some other certificate cannot open the session.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_wrong_pin_or_a_closed_port_fails_the_dial() {
    let (address, _) = edge(true).await;
    let wrong = base64::engine::general_purpose::STANDARD.encode([7u8; 32]);
    let failure = NativeProber
        .probe(route_to(address, wrong))
        .await
        .unwrap_err();
    assert_eq!(failure.stage, ProbeStage::Dial);
    let closed: SocketAddr = "127.0.0.1:9".parse().unwrap();
    let (_, pin) = edge(true).await;
    let failure = NativeProber.probe(route_to(closed, pin)).await.unwrap_err();
    assert_eq!(failure.stage, ProbeStage::Dial);
}
