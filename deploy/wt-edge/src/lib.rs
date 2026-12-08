//! citadel-wt-edge: browser WebTransport in, a hosted workspace's WebSocket out (plan R6, S6).
//!
//! It holds no keys and parses nothing: the bytes are the Citadel session's ciphertext, end to end
//! between the client and the workspace. It sees what any WebSocket edge sees, timing and sizes.

pub mod edge;
pub mod limits;
pub mod metrics;
pub mod pump;
pub mod refusal;
pub mod route;
pub mod settings;
pub mod status;
pub mod upstream;

use std::net::SocketAddr;
use std::sync::Arc;

use edge::{Edge, Shared};
use limits::Admission;
use settings::Settings;

/// A bound edge and its status socket, ready to run.
pub struct Bound {
    pub edge: Edge,
    pub status: tokio::net::TcpListener,
    pub shared: Arc<Shared>,
}

/// Binds the UDP endpoint and the status socket. `listen` is resolved here, so fly.io's
/// `fly-global-services` name (the only address its UDP replies may leave from) works as is.
pub async fn bind(
    settings: Settings,
    upstream_tls: Arc<rustls::ClientConfig>,
) -> Result<Bound, String> {
    let bind = resolve(&settings.listen).await?;
    let config = edge::server_config(
        bind,
        &settings.tls_cert_pem,
        &settings.tls_key_pem,
        settings.limits.idle_timeout,
    )?;
    let endpoint = wtransport::Endpoint::server(config).map_err(|e| format!("bind {bind}: {e}"))?;
    let status = tokio::net::TcpListener::bind(settings.status_listen)
        .await
        .map_err(|e| format!("bind {}: {e}", settings.status_listen))?;
    let dialer = upstream::Dialer::new(
        upstream_tls,
        &settings.edge_secret,
        settings.limits.upstream_connect_timeout,
    )?;
    let shared = Arc::new(Shared {
        admission: Admission::new(
            settings.limits.max_sessions,
            settings.limits.max_sessions_per_ip,
        ),
        router: settings.router,
        dialer,
        limits: settings.limits,
        metrics: metrics::Metrics::default(),
    });
    Ok(Bound {
        edge: Edge::new(endpoint, shared.clone()),
        status,
        shared,
    })
}

async fn resolve(listen: &str) -> Result<SocketAddr, String> {
    let mut addrs = tokio::net::lookup_host(listen)
        .await
        .map_err(|e| format!("EDGE_LISTEN {listen:?}: {e}"))?;
    addrs
        .find(SocketAddr::is_ipv4)
        .ok_or_else(|| format!("EDGE_LISTEN {listen:?} has no IPv4 address"))
}
