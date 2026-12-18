//! Measures a WebTransport edge's probe URL natively: the dial (QUIC, TLS, CONNECT), the round
//! trip of bytes echoed on one stream, and the loss of 1200-byte datagrams, which is what QUIC
//! itself sends and what fly.io's UDP ingress lost. The edge echoes both and dials nothing.

use super::measure::{ProbeFailure, ProbeOutcome, ProbeSamples, ProbeStage};
use super::{WebTransportProber, WebTransportRoute, WebTransportTrust};
use futures::future::BoxFuture;
use std::collections::HashSet;
use std::net::{Ipv4Addr, Ipv6Addr, SocketAddr, SocketAddrV6};
use std::pin::Pin;
use std::time::{Duration, Instant};
use wtransport::config::{DnsLookupFuture, DnsResolver, Ipv6DualStackConfig};
use wtransport::{ClientConfig, Endpoint};

/// The session must open within this, or the edge is unreachable from here.
const DIAL_TIMEOUT: Duration = Duration::from_secs(10);
/// Stream echoes the round trip is the median of, and the bytes of each.
const ECHOES: usize = 5;
const ECHO_BYTES: usize = 64;
/// Datagrams sent, their size, their spacing, and how long their echoes are waited for.
const DATAGRAMS: u32 = 20;
const DATAGRAM_BYTES: usize = 1200;
const DATAGRAM_GAP: Duration = Duration::from_millis(10);
const ECHO_WAIT: Duration = Duration::from_secs(3);

pub struct NativeProber;

impl WebTransportProber for NativeProber {
    fn probe(&self, route: WebTransportRoute) -> BoxFuture<'static, ProbeOutcome> {
        Box::pin(probe(route))
    }
}

fn failed(stage: ProbeStage) -> impl Fn(String) -> ProbeFailure {
    move |reason| ProbeFailure { stage, reason }
}

async fn probe(route: WebTransportRoute) -> ProbeOutcome {
    let dial = failed(ProbeStage::Dial);
    let echo = failed(ProbeStage::Echo);
    let (host, port) = route
        .edge_authority()
        .ok_or_else(|| dial("the probe URL names no host".into()))?;
    let destination = tokio::net::lookup_host((host.as_str(), port))
        .await
        .map_err(|e| dial(format!("{host} does not resolve: {e}")))?
        .next()
        .ok_or_else(|| dial(format!("{host} resolves to no address")))?;
    let endpoint = Endpoint::client(config(destination, &route.trust).map_err(&dial)?)
        .map_err(|e| dial(e.to_string()))?;
    let began = Instant::now();
    let connection = tokio::time::timeout(DIAL_TIMEOUT, endpoint.connect(route.probe_url.as_str()))
        .await
        .map_err(|_| dial(format!("no session within {DIAL_TIMEOUT:?}")))?
        .map_err(|e| dial(e.to_string()))?;
    let dial_ms = began.elapsed().as_secs_f64() * 1000.0;

    let opening = connection
        .open_bi()
        .await
        .map_err(|e| echo(e.to_string()))?;
    let (mut send, mut recv) = opening.await.map_err(|e| echo(e.to_string()))?;
    let mut echo_rtts_ms = Vec::with_capacity(ECHOES);
    for round in 0..ECHOES {
        let bytes = [round as u8; ECHO_BYTES];
        let sent = Instant::now();
        send.write_all(&bytes)
            .await
            .map_err(|e| echo(e.to_string()))?;
        let mut back = [0u8; ECHO_BYTES];
        tokio::time::timeout(ECHO_WAIT, recv.read_exact(&mut back))
            .await
            .map_err(|_| echo(format!("no echo within {ECHO_WAIT:?}")))?
            .map_err(|e| echo(e.to_string()))?;
        if back != bytes {
            return Err(echo("the echo was not what was sent".into()));
        }
        echo_rtts_ms.push(sent.elapsed().as_secs_f64() * 1000.0);
    }

    let (datagrams_sent, datagrams_echoed) = datagrams(&connection).await;
    connection.close(0u32.into(), b"measured");
    Ok(ProbeSamples {
        dial_ms,
        echo_rtts_ms,
        datagrams_sent,
        datagrams_echoed,
    })
}

/// `(sent, echoed)`; `(0, 0)` when the session takes no datagram of this size.
async fn datagrams(connection: &wtransport::Connection) -> (u32, u32) {
    if connection
        .max_datagram_size()
        .is_none_or(|max| max < DATAGRAM_BYTES)
    {
        return (0, 0);
    }
    let mut sent = 0;
    for index in 0..DATAGRAMS {
        let mut payload = vec![0u8; DATAGRAM_BYTES];
        payload[..4].copy_from_slice(&index.to_be_bytes());
        if connection.send_datagram(payload).is_ok() {
            sent += 1;
        }
        tokio::time::sleep(DATAGRAM_GAP).await;
    }
    let mut echoed = HashSet::new();
    let deadline = tokio::time::Instant::now() + ECHO_WAIT;
    while echoed.len() < sent as usize {
        let Ok(Ok(datagram)) =
            tokio::time::timeout_at(deadline, connection.receive_datagram()).await
        else {
            break;
        };
        if let Some(index) = datagram.payload().get(..4) {
            echoed.insert(u32::from_be_bytes([index[0], index[1], index[2], index[3]]));
        }
    }
    (sent, u32::try_from(echoed.len()).unwrap_or(u32::MAX))
}

/// A socket of the destination's own family (as the SDK's dial: a dual-stack socket reaching an
/// IPv4 edge as mapped IPv6 hears nothing on macOS), trusting what the route says to trust.
fn config(destination: SocketAddr, trust: &WebTransportTrust) -> Result<ClientConfig, String> {
    let builder = match destination {
        SocketAddr::V4(_) => {
            ClientConfig::builder().with_bind_address((Ipv4Addr::UNSPECIFIED, 0).into())
        }
        SocketAddr::V6(_) => ClientConfig::builder().with_bind_address_v6(
            SocketAddrV6::new(Ipv6Addr::UNSPECIFIED, 0, 0, 0),
            Ipv6DualStackConfig::Deny,
        ),
    };
    let builder = match trust {
        WebTransportTrust::WebPki => builder.with_native_certs(),
        WebTransportTrust::CertificateHashes(hashes) => {
            builder.with_server_certificate_hashes(digests(hashes)?)
        }
    };
    Ok(builder
        .max_idle_timeout(Some(DIAL_TIMEOUT))
        .map_err(|e| e.to_string())?
        .dns_resolver(Resolved(destination))
        .build())
}

fn digests(hashes: &[String]) -> Result<Vec<wtransport::tls::Sha256Digest>, String> {
    use base64::Engine;
    hashes
        .iter()
        .map(|hash| {
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(hash)
                .map_err(|e| format!("a pinned hash is not base64: {e}"))?;
            let bytes: [u8; 32] = bytes
                .try_into()
                .map_err(|_| "a pinned hash is not SHA-256".to_string())?;
            Ok(bytes.into())
        })
        .collect()
}

#[derive(Debug)]
struct Resolved(SocketAddr);

impl DnsResolver for Resolved {
    fn resolve(&self, _: &str) -> Pin<Box<dyn DnsLookupFuture>> {
        let address = self.0;
        Box::pin(async move { Ok(Some(address)) })
    }
}
