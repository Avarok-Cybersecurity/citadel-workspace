//! The transports browsers reach this agent on, assembled into the one interface the kernel
//! serves (the connector's `BrowserInterface`).
//!
//! - Default: WebTransport on UDP `127.0.0.1:<port>` for hosted pages, under a certificate this
//!   agent mints and rotates (kept in `<data dir>/loopback-wt/`). When the system refuses that
//!   UDP port, one of a few fixed others (wt_port.rs); the link names the one bound. On TCP
//!   `<bind>` (loopback only, never moved): the native path, plain ws for the menu-bar app that
//!   refuses any request carrying an Origin, and, on the same port, the legacy wss bridge for UIs
//!   and agents in the field (legacy_wss_bridge.rs).
//! - `--no-tls`: plain ws only, for the dev container behind its same-origin proxy, where the
//!   page is itself on loopback and no WebTransport port is published.

use crate::legacy_wss_bridge;
use crate::listen_failure::{ListenFailure, Transport};
use crate::wt_port;
use citadel_internal_service_connector::io_interface::browser::BrowserInterface;
use citadel_internal_service_connector::io_interface::legacy_wss_bridge::LegacyWssBridge;
use citadel_internal_service_connector::io_interface::origin_policy::OriginPolicy;
use citadel_internal_service_connector::io_interface::websockets::WebSocketInterface;
use citadel_internal_service_connector::io_interface::webtransport::certs::driver::{
    now_unix, CertDriver,
};
use citadel_internal_service_connector::io_interface::webtransport::certs::schedule::PRODUCTION;
use citadel_internal_service_connector::io_interface::webtransport::certs::store::{
    CertStore, FsCertStore, MemoryCertStore, LINK_FILE,
};
use citadel_internal_service_connector::io_interface::webtransport::certs::ServedCerts;
use citadel_internal_service_connector::io_interface::webtransport::WebTransportInterface;
use citadel_sdk::prelude::BackendType;
use std::error::Error;
use std::net::{Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio::sync::watch;

/// The directory under the data directory the loopback certificates are kept in.
pub(crate) const CERT_DIR: &str = "loopback-wt";

pub(crate) struct BrowserTransports {
    pub io: BrowserInterface,
    /// Keeps them on schedule; the caller spawns `run` for the life of the agent.
    pub driver: Option<CertDriver>,
}

/// Where the agent writes the launchers' link; `None` without a data directory. Read by the
/// Windows tray (the Mac app reads the same file itself).
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn link_file(backend: &BackendType) -> Option<PathBuf> {
    match backend {
        BackendType::Filesystem(dir) => Some(Path::new(dir).join(CERT_DIR).join(LINK_FILE)),
        _ => None,
    }
}

fn cert_store(backend: &BackendType) -> std::io::Result<Arc<dyn CertStore>> {
    Ok(match backend {
        BackendType::Filesystem(dir) => Arc::new(FsCertStore::open(Path::new(dir).join(CERT_DIR))?),
        // No data directory: the certificate lasts the process, and pages need a new link after
        // a restart. Only tests and development run this backend.
        _ => Arc::new(MemoryCertStore::default()),
    })
}

/// Opens the two listeners. The seam is where the operating system can refuse a port, so the
/// startup path is tested against a refusal without one actually happening.
pub(crate) trait Listeners {
    async fn tcp(
        &self,
        bind: SocketAddr,
        origins: OriginPolicy,
        bridge: Option<LegacyWssBridge>,
    ) -> std::io::Result<WebSocketInterface>;
    fn udp(
        &self,
        port: u16,
        origins: OriginPolicy,
        certs: watch::Receiver<ServedCerts>,
    ) -> std::io::Result<WebTransportInterface>;
}

pub(crate) struct SystemListeners;

impl Listeners for SystemListeners {
    async fn tcp(
        &self,
        bind: SocketAddr,
        origins: OriginPolicy,
        bridge: Option<LegacyWssBridge>,
    ) -> std::io::Result<WebSocketInterface> {
        WebSocketInterface::new_loopback(bind, origins, bridge).await
    }

    fn udp(
        &self,
        port: u16,
        origins: OriginPolicy,
        certs: watch::Receiver<ServedCerts>,
    ) -> std::io::Result<WebTransportInterface> {
        WebTransportInterface::bind(port, origins, certs)
    }
}

pub(crate) async fn bind(
    listeners: &impl Listeners,
    bind: SocketAddr,
    no_tls: bool,
    origins: OriginPolicy,
    backend: &BackendType,
) -> Result<BrowserTransports, Box<dyn Error>> {
    if no_tls {
        citadel_logging::warn!(target: "citadel",
            "Serving plain ws:// only (--no-tls): for a page on loopback behind a same-origin proxy. \
             Hosted pages cannot reach this agent.");
        let ws = WebSocketInterface::new(bind, origins)
            .await
            .map_err(|e| ListenFailure::new(Transport::Tcp, bind, e))?;
        return Ok(BrowserTransports {
            io: BrowserInterface::new(Some(ws), None)?,
            driver: None,
        });
    }
    let tcp = listeners
        .tcp(bind, origins.clone(), Some(legacy_wss_bridge::bridge()?))
        .await
        .map_err(|e| ListenFailure::new(Transport::Tcp, bind, e))?;
    let tcp_port = tcp.local_addr()?.port();
    let (prepared, certs) = CertDriver::prepare(cert_store(backend)?, PRODUCTION, now_unix())?;
    let wt = bind_webtransport(listeners, tcp_port, origins, certs)?;
    let port = wt.port();
    // The link carries the port actually bound, so a page opened from the menu bar dials it.
    let driver = prepared.listening_on(port)?;
    citadel_logging::info!(target: "citadel",
        "Hosted pages: WebTransport on udp 127.0.0.1:{port}; native ws and legacy wss bridge on tcp {bind}");
    Ok(BrowserTransports {
        io: BrowserInterface::new(Some(tcp), Some(wt))?,
        driver: Some(driver),
    })
}

/// WebTransport on the first of `wt_port::candidates(tcp_port)` the system grants. A refused or
/// taken port moves on to the next; the last one refused, or any other failure, stops startup
/// naming that port (listen_failure.rs).
fn bind_webtransport(
    listeners: &impl Listeners,
    tcp_port: u16,
    origins: OriginPolicy,
    certs: watch::Receiver<ServedCerts>,
) -> Result<WebTransportInterface, ListenFailure> {
    let candidates = wt_port::candidates(tcp_port);
    let mut refused = Vec::new();
    for (i, port) in candidates.iter().copied().enumerate() {
        let addr = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
        match listeners.udp(port, origins.clone(), certs.clone()) {
            Ok(wt) => return Ok(wt),
            Err(e) if wt_port::tries_another(&e) && i + 1 < candidates.len() => {
                citadel_logging::warn!(target: "citadel",
                    "WebTransport cannot listen on udp {addr} ({e}); trying udp port {}",
                    candidates[i + 1]);
                refused.push(port);
            }
            Err(e) => {
                return Err(ListenFailure::new(Transport::Udp, addr, e).after_refusals(refused))
            }
        }
    }
    unreachable!("the last candidate either binds or returns its failure")
}

#[cfg(test)]
#[path = "browser_transports_tests.rs"]
mod tests;
