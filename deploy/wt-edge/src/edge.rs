//! The accept loop: admit, route, dial the workspace, then answer the browser and relay.
//!
//! The order is the point. Over-cap sessions are refused before their TLS handshake (no work is
//! spent on them). The workspace is dialled BEFORE the CONNECT is answered, so a browser's
//! WebTransport is "ready" only when the workspace really took the socket: an edge that cannot
//! reach the workspace loses the client's race to the WebSocket instead of winning it with a
//! dead route.

use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use wtransport::endpoint::{endpoint_side::Server, IncomingSession};
use wtransport::Endpoint;

use crate::limits::{Admission, Ticket};
use crate::metrics::{Ended, Metrics};
use crate::pump::relay;
use crate::refusal::{Answer, Refusal};
use crate::route::Router;
use crate::settings::Limits;
use crate::upstream::Dialer;

/// What every session shares.
pub struct Shared {
    pub router: Router,
    pub dialer: Dialer,
    pub limits: Limits,
    pub admission: Admission,
    pub metrics: Metrics,
}

pub struct Edge {
    endpoint: Endpoint<Server>,
    shared: Arc<Shared>,
}

impl Edge {
    pub fn new(endpoint: Endpoint<Server>, shared: Arc<Shared>) -> Self {
        Self { endpoint, shared }
    }

    pub fn local_addr(&self) -> std::io::Result<SocketAddr> {
        self.endpoint.local_addr()
    }

    /// Relays sessions until the task running this is dropped.
    pub async fn run(self) {
        loop {
            let incoming = self.endpoint.accept().await;
            let shared = self.shared.clone();
            match shared.admission.try_admit(incoming.remote_address().ip()) {
                Err(refusal) => {
                    shared.metrics.refused(refusal);
                    incoming.refuse();
                }
                Ok(ticket) => {
                    tokio::spawn(async move {
                        let ended = session(incoming, ticket, &shared).await;
                        log::debug!("session ended: {ended:?}");
                    });
                }
            }
        }
    }
}

async fn session(
    incoming: IncomingSession,
    _ticket: Ticket,
    shared: &Shared,
) -> Result<Ended, Refusal> {
    let client = incoming.remote_address().ip();
    // A client that completes QUIC but never sends its CONNECT holds a slot only this long.
    let request = match tokio::time::timeout(shared.limits.upstream_connect_timeout, incoming).await
    {
        Ok(Ok(request)) => request,
        _ => return Ok(Ended::Error),
    };
    let upstream = match shared.router.upstream(request.authority(), request.path()) {
        Ok(url) => shared.dialer.dial(&url, client, request.origin()).await,
        Err(refusal) => Err(refusal),
    };
    let upstream = match upstream {
        Ok(upstream) => upstream,
        Err(refusal) => {
            shared.metrics.refused(refusal);
            match refusal.answer() {
                Answer::Forbidden => request.forbidden().await,
                Answer::NotFound => request.not_found().await,
                Answer::TooManyRequests => request.too_many_requests().await,
            }
            return Err(refusal);
        }
    };
    let Ok(connection) = request.accept().await else {
        shared.metrics.ended(Ended::Error);
        return Ok(Ended::Error);
    };
    shared.metrics.relayed();
    let stream = tokio::time::timeout(
        shared.limits.upstream_connect_timeout,
        connection.accept_bi(),
    )
    .await;
    let ended = match stream {
        Ok(Ok((send, recv))) => relay(recv, send, upstream, &shared.limits, &shared.metrics).await,
        _ => Ended::Error,
    };
    shared.metrics.rtt(connection.rtt());
    shared.metrics.ended(ended);
    connection.close(0u32.into(), b"");
    Ok(ended)
}

/// The QUIC server: the edge's certificate, TLS 1.3 with the WebTransport ALPN, the aws-lc-rs
/// provider (X25519MLKEM768 offered first, plan D3), and keep-alives so a quiet session's QUIC
/// path stays open as long as the relay's own idle cap allows.
pub fn server_config(
    bind: SocketAddr,
    cert_pem: &str,
    key_pem: &str,
    idle_timeout: Duration,
) -> Result<wtransport::ServerConfig, String> {
    use rustls::pki_types::pem::PemObject;
    use rustls::pki_types::{CertificateDer, PrivateKeyDer};

    let chain = CertificateDer::pem_slice_iter(cert_pem.as_bytes())
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("EDGE_TLS_CERT_PEM: {e}"))?;
    if chain.is_empty() {
        return Err("EDGE_TLS_CERT_PEM holds no certificate".into());
    }
    let key = PrivateKeyDer::from_pem_slice(key_pem.as_bytes())
        .map_err(|e| format!("EDGE_TLS_KEY_PEM: {e}"))?;
    let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
    let mut tls = rustls::ServerConfig::builder_with_provider(provider)
        .with_protocol_versions(&[&rustls::version::TLS13])
        .map_err(|e| e.to_string())?
        .with_no_client_auth()
        .with_single_cert(chain, key)
        .map_err(|e| format!("the edge's certificate and key: {e}"))?;
    tls.alpn_protocols = vec![wtransport::tls::WEBTRANSPORT_ALPN.to_vec()];

    // QUIC's own idle timer must outlast the relay's: the relay decides when a session is idle.
    let quic_idle = idle_timeout + Duration::from_secs(30);
    wtransport::ServerConfig::builder()
        .with_bind_address(bind)
        .with_custom_tls(tls)
        .keep_alive_interval(Some(Duration::from_secs(15)))
        .max_idle_timeout(Some(quic_idle))
        .map_err(|_| "EDGE_IDLE_TIMEOUT_SECS is too long for QUIC".to_string())
        .map(|b| b.build())
}
