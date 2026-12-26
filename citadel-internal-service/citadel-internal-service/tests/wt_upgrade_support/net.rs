//! The WebTransport side of the world: the SDK's `WebEdge` in front of the server's WebSocket,
//! an echo endpoint the agent measures the edge by (stream bytes and datagrams sent back, as a
//! relay edge's `/probe` does), and a counting UDP relay in front of each, which a test can slow.

use base64::Engine;
use citadel_internal_service::kernel::web_transport::{WebTransportRoute, WebTransportTrust};
use citadel_sdk::prelude::*;
use std::error::Error;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::net::UdpSocket;
use wtransport::endpoint::IncomingSessionFuture;
use wtransport::quinn;

/// Test values: a keep-alive well inside the idle timeout.
const TIMINGS: WebTransportTimings = WebTransportTimings {
    keep_alive: Duration::from_secs(1),
    max_idle: Duration::from_secs(10),
};

/// What the relays share: the delay each datagram is held for, and what they carried.
#[derive(Default)]
pub struct Shared {
    delay_ms: AtomicU64,
    /// Datagrams through the edge's relay (the session's path), both ways.
    pub edge: AtomicU64,
    /// Datagrams through the probe's relay.
    pub probe: AtomicU64,
}

impl Shared {
    /// Holds every datagram, both ways, for `delay` from now on.
    pub fn slow(&self, delay: Duration) {
        let ms = u64::try_from(delay.as_millis()).unwrap_or(u64::MAX);
        self.delay_ms.store(ms, Ordering::SeqCst);
    }

    pub fn carried(&self) -> u64 {
        self.edge.load(Ordering::SeqCst)
    }

    pub fn probed(&self) -> u64 {
        self.probe.load(Ordering::SeqCst)
    }
}

#[derive(Clone, Copy)]
enum Relay {
    Edge,
    Probe,
}

/// The edge in front of `websocket`, and the route that names it (through its relay) and its
/// probe (through the other), pinned to their one certificate.
pub async fn edge_before(
    websocket: SocketAddr,
) -> Result<(Arc<Shared>, WebTransportRoute), Box<dyn Error>> {
    let identity = wtransport::Identity::self_signed(["127.0.0.1"])?;
    let certificate = identity.certificate_chain().as_slice()[0].clone();
    let hash = base64::engine::general_purpose::STANDARD.encode(certificate.hash().as_ref());
    let edge_addr = SocketAddr::from(([127, 0, 0, 1], free_udp_port()));
    let upstream = WebSocketEndpoint::parse(&format!("ws://127.0.0.1:{}/acme", websocket.port()))?;
    let edge = WebEdge {
        listen: WebTransportListen {
            addr: edge_addr,
            certificate_chain_der: vec![certificate.der().to_vec()],
            private_key_pkcs8_der: identity.private_key().secret_der().to_vec(),
            timings: TIMINGS,
        },
        upstream: Arc::new(move |_: &str| Some(upstream.clone())),
        max_sessions: 8,
        upstream_client: NativeClientConfig::accepting_any_certificate(),
        upstream_verification: CertVerification::SelfSignedAccepted,
    }
    .bind()?;
    drop(tokio::spawn(edge.run()));
    let probe_addr = echo(identity).await?;
    let shared = Arc::new(Shared::default());
    let edge_front = relay(edge_addr, shared.clone(), Relay::Edge).await?;
    let probe_front = relay(probe_addr, shared.clone(), Relay::Probe).await?;
    let route = WebTransportRoute {
        relay_id: "turn1".into(),
        relay_host: "turn1.avarok.net".into(),
        url: format!("https://{edge_front}/t/acme"),
        probe_url: format!("https://{probe_front}/probe"),
        trust: WebTransportTrust::CertificateHashes(vec![hash]),
        label: "Avarok relay 1".into(),
        region: "US East".into(),
        country: "US".into(),
    };
    Ok((shared, route))
}

/// A WebTransport endpoint that echoes each session's stream bytes and datagrams.
///
/// It accepts on its own QUIC endpoint, as the SDK's listeners do (native_wt_endpoint.rs), so
/// the loop ends when the endpoint closes. wtransport's `Endpoint::accept` panics then instead,
/// and a runtime shutting down closes it while the loop can still be polled: the suite's panic
/// hook exited a test that had passed (Windows CI, 2026-12-24).
async fn echo(identity: wtransport::Identity) -> Result<SocketAddr, Box<dyn Error>> {
    let loopback = SocketAddr::from(([127, 0, 0, 1], 0));
    let config = wtransport::ServerConfig::builder()
        .with_bind_address(loopback)
        .with_identity(identity)
        .build();
    // The SDK turns on wtransport's "quinn" feature, which re-exports the QUIC crate it uses.
    let endpoint = quinn::Endpoint::new(
        config.quic_endpoint_config().clone(),
        Some(config.quic_config().clone()),
        std::net::UdpSocket::bind(loopback)?,
        Arc::new(quinn::TokioRuntime),
    )?;
    let addr = endpoint.local_addr()?;
    drop(tokio::spawn(async move {
        while let Some(incoming) = endpoint.accept().await {
            let incoming = IncomingSessionFuture::with_quic_incoming(incoming);
            drop(tokio::spawn(async move {
                let Ok(request) = incoming.await else { return };
                let Ok(connection) = request.accept().await else {
                    return;
                };
                let datagrams = connection.clone();
                drop(tokio::spawn(async move {
                    while let Ok(datagram) = datagrams.receive_datagram().await {
                        let _ = datagrams.send_datagram(datagram.payload());
                    }
                }));
                let Ok((mut send, mut recv)) = connection.accept_bi().await else {
                    return;
                };
                let mut buf = vec![0u8; 4096];
                while let Ok(Some(n)) = recv.read(&mut buf).await {
                    if send.write_all(&buf[..n]).await.is_err() {
                        return;
                    }
                }
            }));
        }
    }));
    Ok(addr)
}

fn free_udp_port() -> u16 {
    let socket = std::net::UdpSocket::bind("127.0.0.1:0").expect("a loopback UDP port");
    socket.local_addr().expect("its address").port()
}

/// A UDP relay to `to`, holding each datagram for the shared delay and counting it; the client
/// is whoever sent last.
async fn relay(
    to: SocketAddr,
    shared: Arc<Shared>,
    which: Relay,
) -> Result<SocketAddr, Box<dyn Error>> {
    let front = Arc::new(UdpSocket::bind("127.0.0.1:0").await?);
    let back = Arc::new(UdpSocket::bind("127.0.0.1:0").await?);
    back.connect(to).await?;
    let addr = front.local_addr()?;
    let client = Arc::new(Mutex::new(None::<SocketAddr>));
    let count = move |shared: &Shared| match which {
        Relay::Edge => shared.edge.fetch_add(1, Ordering::SeqCst),
        Relay::Probe => shared.probe.fetch_add(1, Ordering::SeqCst),
    };
    let (up, up_shared, up_client) = (
        (front.clone(), back.clone()),
        shared.clone(),
        client.clone(),
    );
    drop(tokio::spawn(async move {
        let mut buf = vec![0u8; 65536];
        while let Ok((n, from)) = up.0.recv_from(&mut buf).await {
            *up_client.lock().unwrap() = Some(from);
            count(&up_shared);
            let (back, bytes) = (up.1.clone(), buf[..n].to_vec());
            later(&up_shared, async move {
                let _ = back.send(&bytes).await;
            })
            .await;
        }
    }));
    drop(tokio::spawn(async move {
        let mut buf = vec![0u8; 65536];
        while let Ok(n) = back.recv(&mut buf).await {
            let Some(to) = *client.lock().unwrap() else {
                continue;
            };
            count(&shared);
            let (front, bytes) = (front.clone(), buf[..n].to_vec());
            later(&shared, async move {
                let _ = front.send_to(&bytes, to).await;
            })
            .await;
        }
    }));
    Ok(addr)
}

/// Runs `send` after the shared delay, or now, in order, when there is none.
async fn later(shared: &Shared, send: impl std::future::Future<Output = ()> + Send + 'static) {
    let delay = Duration::from_millis(shared.delay_ms.load(Ordering::SeqCst));
    if delay.is_zero() {
        return send.await;
    }
    drop(tokio::spawn(async move {
        tokio::time::sleep(delay).await;
        send.await;
    }));
}
