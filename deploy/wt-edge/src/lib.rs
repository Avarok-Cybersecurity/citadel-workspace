//! citadel-wt-edge: browser WebTransport in, a hosted workspace's WebSocket out (plan R6, S6).
//!
//! It holds no keys and parses nothing: the bytes are the Citadel session's ciphertext, end to end
//! between the client and the workspace. It sees what any WebSocket edge sees, timing and sizes.

pub mod edge;
pub mod limits;
pub mod metrics;
pub mod pair_metrics;
pub mod pair_pump;
pub mod pair_token;
pub mod pair_usage;
pub mod pairs;
pub mod probe;
pub mod pump;
pub mod refusal;
pub mod route;
pub mod settings;
pub mod status;
pub mod tls;
pub mod upstream;

use std::net::SocketAddr;
use std::sync::Arc;

use edge::{Edge, Shared};
use limits::Admission;
use settings::Settings;
use tls::ServerSetup;

/// A bound edge and its status socket, ready to run.
pub struct Bound {
    pub edge: Edge,
    pub status: tokio::net::TcpListener,
    pub shared: Arc<Shared>,
}

/// Binds the UDP endpoint and the status socket. `listen` is resolved here, so a host name works
/// as well as an address; an IPv6 one is bound dual stack (`[::]:443` takes IPv4 too).
pub async fn bind(
    settings: Settings,
    upstream_tls: Arc<rustls::ClientConfig>,
) -> Result<Bound, String> {
    let bind = resolve(&settings.listen).await?;
    let setup = ServerSetup {
        bind,
        files: settings.tls.clone(),
        idle_timeout: settings.limits.idle_timeout,
        datagram_send_buffer: settings.limits.datagram_send_buffer,
    };
    let config = setup.config()?;
    let endpoint = wtransport::Endpoint::server(config).map_err(|e| format!("bind {bind}: {e}"))?;
    let status = tokio::net::TcpListener::bind(settings.status_listen)
        .await
        .map_err(|e| format!("bind {}: {e}", settings.status_listen))?;
    let dialer = upstream::Dialer::new(
        upstream_tls,
        &settings.edge_id,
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
        pairs: std::sync::Mutex::new(pairs::Pairs::new(settings.limits.max_pair_sessions)),
        pair_pool: Admission::new(
            settings.limits.max_pair_sessions,
            settings.limits.max_pair_sessions,
        ),
        pair_keys: std::iter::once(&settings.edge_secret)
            .chain(settings.previous_edge_secret.as_ref())
            .map(|secret| pair_token::key(secret))
            .collect(),
        edge_id: settings.edge_id,
        next_side: std::sync::atomic::AtomicU64::new(0),
        limits: settings.limits,
        metrics: metrics::Metrics::default(),
        pair_metrics: pair_metrics::PairMetrics::default(),
        pair_usage: pair_usage::PairUsage::new(
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_err(|e| e.to_string())?
                .as_secs(),
        ),
    });
    Ok(Bound {
        edge: Edge::new(endpoint, shared.clone(), setup),
        status,
        shared,
    })
}

async fn resolve(listen: &str) -> Result<SocketAddr, String> {
    let mut addrs = tokio::net::lookup_host(listen)
        .await
        .map_err(|e| format!("EDGE_LISTEN {listen:?}: {e}"))?;
    addrs
        .next()
        .ok_or_else(|| format!("EDGE_LISTEN {listen:?} has no address"))
}
