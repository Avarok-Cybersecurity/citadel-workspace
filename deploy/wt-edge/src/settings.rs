//! The edge's settings, every one explicit: a missing or malformed setting refuses to start.

use std::net::SocketAddr;
use std::path::PathBuf;
use std::time::Duration;

use crate::route::Router;

/// The relay's read size, and therefore the smallest burst a session's byte bucket may have.
pub const CHUNK_BYTES: usize = 16 * 1024;
/// The shortest edge secret accepted: 32 bytes of entropy, hex-encoded.
pub const MIN_SECRET_LEN: usize = 64;

/// The caps a session and the edge as a whole run under.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Limits {
    /// Sessions relayed at once; one more is refused before its TLS handshake.
    pub max_sessions: usize,
    /// Sessions relayed at once from one client address.
    pub max_sessions_per_ip: usize,
    /// Sustained bytes per second, per session and per direction.
    pub bytes_per_second: u64,
    /// The most bytes a session may send at once before the rate applies.
    pub burst_bytes: u64,
    /// A session that relays no byte either way for this long is closed.
    pub idle_timeout: Duration,
    /// How long the edge waits for the workspace's WebSocket to open.
    pub upstream_connect_timeout: Duration,
    /// How often the edge pings the workspace's WebSocket, which keeps that leg open while the
    /// session is quiet. Pings are not relayed bytes: they do not reset `idle_timeout`.
    pub upstream_ping_interval: Duration,
    /// How long a measurement session (`/probe`) may last, whatever it carries.
    pub probe_max: Duration,
    /// Datagram pair sides (`/p/`) at once: their own pool inside `max_sessions`, and below it,
    /// so pairs never take the last workspace session.
    pub max_pair_sessions: usize,
    /// How long a pair side waits alone, for its partner's first arrival or after it left.
    pub pair_wait: Duration,
    /// A pair side through which no datagram passed either way for this long is closed.
    pub pair_idle: Duration,
    /// The longest a pair side lasts whatever it carries; a fresh token renews it.
    pub pair_lifetime: Duration,
    /// Bytes of datagrams a session may hold unsent before the oldest are dropped. Toward a slow
    /// partner, everything above one burst is stale media queued: QUIC's default (1 MiB) is
    /// seconds of it, dropped silently. Endpoint-wide; only pairs and the probe send datagrams.
    pub datagram_send_buffer: usize,
}

/// Where the edge's certificate and key are read from, at start and again on SIGHUP.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TlsFiles {
    pub cert: PathBuf,
    pub key: PathBuf,
}

/// Everything the edge is configured by.
pub struct Settings {
    /// `host:port` of the UDP socket, e.g. `0.0.0.0:443`.
    pub listen: String,
    /// The plain-HTTP status socket (health and metrics), never published.
    pub status_listen: SocketAddr,
    pub router: Router,
    /// This relay's id in deploy/turn/inventory.json: the workspace looks its secret up by it.
    pub edge_id: String,
    /// Shared with the workspaces' ingress: it is what makes the forwarded client address true.
    pub edge_secret: String,
    /// The secret being replaced, during a rotation only: pairing tokens the Worker minted under it
    /// stay good until they expire. Never used for anything else.
    pub previous_edge_secret: Option<String>,
    pub tls: TlsFiles,
    pub limits: Limits,
}

impl std::fmt::Debug for Settings {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Settings")
            .field("listen", &self.listen)
            .field("status_listen", &self.status_listen)
            .field("router", &self.router)
            .field("edge_id", &self.edge_id)
            .field("tls", &self.tls)
            .field("limits", &self.limits)
            .finish_non_exhaustive()
    }
}

impl Settings {
    /// Reads every setting through `var` (the process environment in `main`).
    pub fn from_vars(var: impl Fn(&str) -> Option<String>) -> Result<Self, String> {
        let get = |name: &str| -> Result<String, String> {
            match var(name) {
                Some(value) if !value.trim().is_empty() => Ok(value),
                _ => Err(format!("{name} is not set")),
            }
        };
        let count = |name: &str| -> Result<u64, String> {
            let value = get(name)?;
            match value.trim().parse::<u64>() {
                Ok(n) if n > 0 => Ok(n),
                _ => Err(format!(
                    "{name} is a whole number above zero, not {value:?}"
                )),
            }
        };
        let seconds = |name: &str| count(name).map(Duration::from_secs);

        let edge_secret = read_secret("EDGE_SECRET_FILE", &get("EDGE_SECRET_FILE")?)?;
        // Named only while the secret is being replaced (deploy/turn README "A new secret").
        let previous_edge_secret = match var("EDGE_PREVIOUS_SECRET_FILE") {
            Some(file) => Some(read_secret("EDGE_PREVIOUS_SECRET_FILE", &file)?),
            None => None,
        };
        let edge_id = get("EDGE_ID")?;
        if edge_id.len() > 20
            || !edge_id
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        {
            return Err(format!(
                "EDGE_ID is an inventory id (a-z0-9), not {edge_id:?}"
            ));
        }
        let status_listen = get("EDGE_STATUS_LISTEN")?
            .parse::<SocketAddr>()
            .map_err(|e| format!("EDGE_STATUS_LISTEN is an ip:port: {e}"))?;
        let limits = Limits {
            max_sessions: usize::try_from(count("EDGE_MAX_SESSIONS")?)
                .map_err(|e| e.to_string())?,
            max_sessions_per_ip: usize::try_from(count("EDGE_MAX_SESSIONS_PER_IP")?)
                .map_err(|e| e.to_string())?,
            bytes_per_second: count("EDGE_BYTES_PER_SECOND")?,
            burst_bytes: count("EDGE_BURST_BYTES")?,
            idle_timeout: seconds("EDGE_IDLE_TIMEOUT_SECS")?,
            upstream_connect_timeout: seconds("EDGE_UPSTREAM_CONNECT_TIMEOUT_SECS")?,
            upstream_ping_interval: seconds("EDGE_UPSTREAM_PING_SECS")?,
            probe_max: seconds("EDGE_PROBE_MAX_SECS")?,
            max_pair_sessions: usize::try_from(count("EDGE_MAX_PAIR_SESSIONS")?)
                .map_err(|e| e.to_string())?,
            pair_wait: seconds("EDGE_PAIR_WAIT_SECS")?,
            pair_idle: seconds("EDGE_PAIR_IDLE_SECS")?,
            pair_lifetime: seconds("EDGE_PAIR_MAX_LIFETIME_SECS")?,
            datagram_send_buffer: usize::try_from(count("EDGE_DATAGRAM_SEND_BUFFER_BYTES")?)
                .map_err(|e| e.to_string())?,
        };
        if limits.datagram_send_buffer < crate::pair_pump::PAIR_DATAGRAM_MAX {
            return Err("EDGE_DATAGRAM_SEND_BUFFER_BYTES holds at least one datagram".into());
        }
        if limits.max_pair_sessions >= limits.max_sessions {
            return Err("EDGE_MAX_PAIR_SESSIONS is below EDGE_MAX_SESSIONS".into());
        }
        if limits.max_sessions_per_ip > limits.max_sessions {
            return Err("EDGE_MAX_SESSIONS_PER_IP is at most EDGE_MAX_SESSIONS".into());
        }
        if limits.burst_bytes < CHUNK_BYTES as u64 {
            return Err(format!(
                "EDGE_BURST_BYTES is at least {CHUNK_BYTES}, one read"
            ));
        }
        if limits.upstream_ping_interval >= limits.idle_timeout {
            return Err("EDGE_UPSTREAM_PING_SECS is below EDGE_IDLE_TIMEOUT_SECS".into());
        }
        Ok(Self {
            listen: get("EDGE_LISTEN")?,
            status_listen,
            router: Router::new(&get("EDGE_HOST")?, &get("EDGE_UPSTREAM_TEMPLATE")?)?,
            edge_id,
            edge_secret,
            previous_edge_secret,
            tls: TlsFiles {
                cert: PathBuf::from(get("EDGE_TLS_CERT_FILE")?),
                key: PathBuf::from(get("EDGE_TLS_KEY_FILE")?),
            },
            limits,
        })
    }
}

/// The secret in `file`, named by setting `name`: at least `MIN_SECRET_LEN` hex digits.
fn read_secret(name: &str, file: &str) -> Result<String, String> {
    let secret = std::fs::read_to_string(file)
        .map_err(|e| format!("{name} {file:?}: {e}"))?
        .trim()
        .to_string();
    if secret.len() < MIN_SECRET_LEN || !secret.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(format!("{name} holds at least {MIN_SECRET_LEN} hex digits"));
    }
    Ok(secret)
}
