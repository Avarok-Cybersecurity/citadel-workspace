//! The transports browsers reach this agent on, assembled into the one interface the kernel
//! serves (the connector's `BrowserInterface`).
//!
//! - Default: WebTransport on UDP `127.0.0.1:<port>` for hosted pages, under a certificate this
//!   agent mints and rotates (kept in `<data dir>/loopback-wt/`). On TCP `<bind>` (loopback
//!   only): the native path, plain ws for the menu-bar app that refuses any request carrying an
//!   Origin, and, on the same port, the legacy wss bridge for UIs and agents in the field
//!   (legacy_wss_bridge.rs).
//! - `--no-tls`: plain ws only, for the dev container behind its same-origin proxy, where the
//!   page is itself on loopback and no WebTransport port is published.

use crate::legacy_wss_bridge;
use crate::listen_failure::{ListenFailure, Transport};
use citadel_internal_service_connector::io_interface::browser::BrowserInterface;
use citadel_internal_service_connector::io_interface::legacy_wss_bridge::LegacyWssBridge;
use citadel_internal_service_connector::io_interface::local_owner::OwnerCheck;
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

/// Whether hosted pages are offered WebTransport; without it nothing listens on UDP and they use
/// the wss bridge.
const WEBTRANSPORT_HERE: bool = true;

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
    /// Whether to open the UDP one at all.
    fn offers_webtransport(&self) -> bool;
    async fn tcp(
        &self,
        bind: SocketAddr,
        origins: OriginPolicy,
        bridge: Option<LegacyWssBridge>,
        owners: OwnerCheck,
    ) -> std::io::Result<WebSocketInterface>;
    fn udp(
        &self,
        port: u16,
        origins: OriginPolicy,
        owners: OwnerCheck,
        certs: watch::Receiver<ServedCerts>,
    ) -> std::io::Result<WebTransportInterface>;
}

pub(crate) struct SystemListeners;

impl Listeners for SystemListeners {
    fn offers_webtransport(&self) -> bool {
        WEBTRANSPORT_HERE
    }

    async fn tcp(
        &self,
        bind: SocketAddr,
        origins: OriginPolicy,
        bridge: Option<LegacyWssBridge>,
        owners: OwnerCheck,
    ) -> std::io::Result<WebSocketInterface> {
        WebSocketInterface::new_loopback(bind, origins, bridge, owners).await
    }

    fn udp(
        &self,
        port: u16,
        origins: OriginPolicy,
        owners: OwnerCheck,
        certs: watch::Receiver<ServedCerts>,
    ) -> std::io::Result<WebTransportInterface> {
        WebTransportInterface::bind(port, origins, owners, certs, crate::agent_tls::loopback())
    }
}

pub(crate) async fn bind(
    listeners: &impl Listeners,
    bind: SocketAddr,
    no_tls: bool,
    origins: OriginPolicy,
    owners: OwnerCheck,
    backend: &BackendType,
) -> Result<BrowserTransports, Box<dyn Error>> {
    if no_tls {
        citadel_logging::warn!(target: "citadel",
            "Serving plain ws:// only (--no-tls): for a page on loopback behind a same-origin proxy. \
             Hosted pages cannot reach this agent.");
        let ws = WebSocketInterface::new(bind, origins, owners)
            .await
            .map_err(|e| ListenFailure::new(Transport::Tcp, bind, e))?;
        return Ok(BrowserTransports {
            io: BrowserInterface::new(Some(ws), None)?,
            driver: None,
        });
    }
    let tcp = listeners
        .tcp(
            bind,
            origins.clone(),
            Some(legacy_wss_bridge::bridge()?),
            owners.clone(),
        )
        .await
        .map_err(|e| ListenFailure::new(Transport::Tcp, bind, e))?;
    if !listeners.offers_webtransport() {
        citadel_logging::info!(target: "citadel",
            "Hosted pages: legacy wss bridge, beside native ws, on tcp {bind}; no WebTransport");
        return Ok(BrowserTransports {
            io: BrowserInterface::new(Some(tcp), None)?,
            driver: None,
        });
    }
    let port = tcp.local_addr()?.port();
    let (driver, certs) = CertDriver::start(cert_store(backend)?, PRODUCTION, port, now_unix())?;
    let wt = listeners.udp(port, origins, owners, certs).map_err(|e| {
        ListenFailure::new(
            Transport::Udp,
            SocketAddr::from((Ipv4Addr::LOCALHOST, port)),
            e,
        )
    })?;
    citadel_logging::info!(target: "citadel",
        "Hosted pages: WebTransport on udp 127.0.0.1:{port}; native ws and legacy wss bridge on tcp {bind}");
    Ok(BrowserTransports {
        io: BrowserInterface::new(Some(tcp), Some(wt))?,
        driver: Some(driver),
    })
}

#[cfg(test)]
#[path = "browser_transports_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "browser_transports_tls_tests.rs"]
mod tls_tests;
