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
use citadel_internal_service_connector::io_interface::browser::BrowserInterface;
use citadel_internal_service_connector::io_interface::origin_policy::OriginPolicy;
use citadel_internal_service_connector::io_interface::websockets::WebSocketInterface;
use citadel_internal_service_connector::io_interface::webtransport::certs::driver::{
    now_unix, CertDriver,
};
use citadel_internal_service_connector::io_interface::webtransport::certs::schedule::PRODUCTION;
use citadel_internal_service_connector::io_interface::webtransport::certs::store::{
    CertStore, FsCertStore, MemoryCertStore, LINK_FILE,
};
use citadel_internal_service_connector::io_interface::webtransport::WebTransportInterface;
use citadel_sdk::prelude::BackendType;
use std::error::Error;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::Arc;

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

pub(crate) async fn bind(
    bind: SocketAddr,
    no_tls: bool,
    origins: OriginPolicy,
    backend: &BackendType,
) -> Result<BrowserTransports, Box<dyn Error>> {
    if no_tls {
        citadel_logging::warn!(target: "citadel",
            "Serving plain ws:// only (--no-tls): for a page on loopback behind a same-origin proxy. \
             Hosted pages cannot reach this agent.");
        let ws = WebSocketInterface::new(bind, origins).await?;
        return Ok(BrowserTransports {
            io: BrowserInterface::new(Some(ws), None)?,
            driver: None,
        });
    }
    let tcp =
        WebSocketInterface::new_loopback(bind, origins.clone(), Some(legacy_wss_bridge::bridge()?))
            .await?;
    let port = tcp.local_addr()?.port();
    let (driver, certs) = CertDriver::start(cert_store(backend)?, PRODUCTION, port, now_unix())?;
    let wt = WebTransportInterface::bind(port, origins, certs)?;
    citadel_logging::info!(target: "citadel",
        "Hosted pages: WebTransport on udp 127.0.0.1:{port}; native ws and legacy wss bridge on tcp {bind}");
    Ok(BrowserTransports {
        io: BrowserInterface::new(Some(tcp), Some(wt))?,
        driver: Some(driver),
    })
}
