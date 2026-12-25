//! A real edge on loopback between a real WebTransport client and a real WebSocket server.
#![allow(dead_code)]

pub mod pair;

use std::collections::HashMap;
use std::net::SocketAddr;
use std::pin::Pin;
use std::sync::{Arc, Mutex};

use citadel_wt_edge::edge::Shared;
use citadel_wt_edge::settings::Settings;
use futures_util::{SinkExt, StreamExt};
use tokio::net::TcpListener;
use tokio_tungstenite::tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tokio_tungstenite::tungstenite::http::StatusCode;
use tokio_tungstenite::tungstenite::Message;
use wtransport::config::{
    states::WantsRootStore, ClientConfigBuilder, DnsLookupFuture, DnsResolver,
};
use wtransport::endpoint::ConnectOptions;
use wtransport::{ClientConfig, Endpoint, Identity};

/// This relay's own name: the only host it serves.
pub const HOST: &str = "turn1.wt.test";
pub const EDGE_ID: &str = "turn1";
/// 64 hex digits: the shortest secret the edge accepts.
pub const SECRET: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
pub const ORIGIN: &str = "https://work.example";

/// What the workspace saw of one upgrade.
#[derive(Debug, Clone)]
pub struct Seen {
    pub path: String,
    pub headers: HashMap<String, String>,
}

/// A WebSocket server that echoes binary messages, refuses `/forbidden` with 403, and records
/// every upgrade it is asked for.
pub struct Workspace {
    pub port: u16,
    pub seen: Arc<Mutex<Vec<Seen>>>,
}

pub async fn workspace() -> Workspace {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let seen = Arc::new(Mutex::new(Vec::new()));
    let log = seen.clone();
    tokio::spawn(async move {
        loop {
            let (tcp, _) = listener.accept().await.unwrap();
            let log = log.clone();
            tokio::spawn(async move {
                let callback = |req: &Request, res: Response| -> Result<Response, ErrorResponse> {
                    let headers = req
                        .headers()
                        .iter()
                        .map(|(k, v)| {
                            (k.as_str().to_string(), v.to_str().unwrap_or("").to_string())
                        })
                        .collect();
                    let path = req.uri().path().to_string();
                    log.lock().unwrap().push(Seen {
                        path: path.clone(),
                        headers,
                    });
                    if path == "/forbidden" {
                        let mut refusal = ErrorResponse::new(None);
                        *refusal.status_mut() = StatusCode::FORBIDDEN;
                        return Err(refusal);
                    }
                    Ok(res)
                };
                let Ok(mut ws) = tokio_tungstenite::accept_hdr_async(tcp, callback).await else {
                    return;
                };
                while let Some(Ok(message)) = ws.next().await {
                    if let Message::Binary(data) = message {
                        if ws.send(Message::Binary(data)).await.is_err() {
                            return;
                        }
                    }
                }
            });
        }
    });
    Workspace { port, seen }
}

/// A fresh directory for one edge's files, removed with the process's temp dir.
pub fn scratch() -> std::path::PathBuf {
    static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!("wt-edge-test-{}-{n}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// Writes `identity` as the edge's certificate and key files in `dir`.
pub fn write_identity(dir: &std::path::Path, identity: &Identity) {
    std::fs::write(
        dir.join("cert.pem"),
        identity.certificate_chain().as_slice()[0].to_pem(),
    )
    .unwrap();
    std::fs::write(dir.join("key.pem"), identity.private_key().to_secret_pem()).unwrap();
}

/// The edge's settings for tests, with `overrides` replacing named values. Its certificate is a
/// fresh self-signed one, in `dir` (`scratch()`), which a test may rewrite and reload.
pub fn settings_in(
    dir: &std::path::Path,
    workspace_port: u16,
    overrides: &[(&str, &str)],
) -> Settings {
    let vars = vars_in(dir, workspace_port, overrides);
    Settings::from_vars(|name| vars.get(name).cloned()).unwrap()
}

/// The variables `settings_in` reads, with its files written to `dir`.
pub fn vars_in(
    dir: &std::path::Path,
    workspace_port: u16,
    overrides: &[(&str, &str)],
) -> HashMap<String, String> {
    write_identity(dir, &Identity::self_signed(["localhost"]).unwrap());
    std::fs::write(dir.join("secret"), format!("{SECRET}\n")).unwrap();
    let file = |name: &str| dir.join(name).to_string_lossy().into_owned();
    let mut vars: HashMap<String, String> = [
        ("EDGE_LISTEN", "127.0.0.1:0".to_string()),
        ("EDGE_STATUS_LISTEN", "127.0.0.1:0".to_string()),
        ("EDGE_HOST", HOST.to_string()),
        ("EDGE_ID", EDGE_ID.to_string()),
        (
            "EDGE_UPSTREAM_TEMPLATE",
            format!("ws://127.0.0.1:{workspace_port}/{{org}}"),
        ),
        ("EDGE_SECRET_FILE", file("secret")),
        ("EDGE_TLS_CERT_FILE", file("cert.pem")),
        ("EDGE_TLS_KEY_FILE", file("key.pem")),
        ("EDGE_PROBE_MAX_SECS", "30".to_string()),
        ("EDGE_MAX_PAIR_SESSIONS", "4".to_string()),
        ("EDGE_PAIR_WAIT_SECS", "30".to_string()),
        ("EDGE_PAIR_IDLE_SECS", "120".to_string()),
        ("EDGE_PAIR_MAX_LIFETIME_SECS", "3600".to_string()),
        ("EDGE_DATAGRAM_SEND_BUFFER_BYTES", "65536".to_string()),
        ("EDGE_MAX_SESSIONS", "8".to_string()),
        ("EDGE_MAX_SESSIONS_PER_IP", "8".to_string()),
        ("EDGE_BYTES_PER_SECOND", "100000000".to_string()),
        ("EDGE_BURST_BYTES", "100000000".to_string()),
        ("EDGE_IDLE_TIMEOUT_SECS", "30".to_string()),
        ("EDGE_UPSTREAM_CONNECT_TIMEOUT_SECS", "5".to_string()),
        ("EDGE_UPSTREAM_PING_SECS", "10".to_string()),
    ]
    .into_iter()
    .map(|(k, v)| (k.to_string(), v))
    .collect();
    for (k, v) in overrides {
        vars.insert(k.to_string(), v.to_string());
    }
    vars
}

/// `settings_in` a fresh directory.
pub fn settings(workspace_port: u16, overrides: &[(&str, &str)]) -> Settings {
    settings_in(&scratch(), workspace_port, overrides)
}

/// Starts an edge; returns its UDP address and shared state.
pub async fn edge(settings: Settings) -> (SocketAddr, Arc<Shared>) {
    let tls = citadel_wt_edge::upstream::client_tls().unwrap();
    let bound = citadel_wt_edge::bind(settings, tls).await.unwrap();
    let addr = bound.edge.local_addr().unwrap();
    let shared = bound.shared.clone();
    tokio::spawn(bound.edge.run());
    tokio::spawn(citadel_wt_edge::status::serve(bound.status, bound.shared));
    (addr, shared)
}

/// Every name resolves to loopback, so `https://<any host>:<port>/` reaches the test edge.
#[derive(Debug)]
pub struct Loopback;

impl DnsResolver for Loopback {
    fn resolve(&self, host: &str) -> Pin<Box<dyn DnsLookupFuture>> {
        let port = host
            .rsplit_once(':')
            .and_then(|(_, p)| p.parse::<u16>().ok())
            .unwrap_or(443);
        Box::pin(async move { Ok(Some(SocketAddr::from(([127, 0, 0, 1], port)))) })
    }
}

/// A client socket on 127.0.0.1, never the dual-stack `[::]:0` that `with_bind_default` binds.
/// macOS gives a dual-stack socket a port another socket already holds on 127.0.0.1 (another
/// test's edge, any process's), and the replies to that port go to the other socket: the
/// handshake then times out. An IPv4 port is never one that is taken, on either family.
pub fn loopback_client() -> ClientConfigBuilder<WantsRootStore> {
    ClientConfig::builder().with_bind_address(SocketAddr::from(([127, 0, 0, 1], 0)))
}

/// Opens a session to `https://<host>:<port><path>` as a page at `ORIGIN` would.
pub async fn connect(
    edge: SocketAddr,
    host: &str,
    path: &str,
) -> Result<wtransport::Connection, wtransport::error::ConnectingError> {
    let config = loopback_client()
        .with_no_cert_validation()
        .dns_resolver(Loopback)
        .build();
    connect_with(config, edge, host, path).await
}

/// `connect`, with the client's own configuration (a pinned certificate hash, say).
pub async fn connect_with(
    config: ClientConfig,
    edge: SocketAddr,
    host: &str,
    path: &str,
) -> Result<wtransport::Connection, wtransport::error::ConnectingError> {
    let client = Endpoint::client(config).unwrap();
    let url = format!("https://{host}:{}{path}", edge.port());
    client
        .connect(
            ConnectOptions::builder(url)
                .add_header("origin", ORIGIN)
                .build(),
        )
        .await
}
