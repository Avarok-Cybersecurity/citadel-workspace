//! The installed agent, for the handover E2E (e2e/handover.mjs): the same kernel the shipped
//! agent runs, on a WebSocket the E2E page's origin alone may open, over a filesystem backend in
//! a directory the run owns. Never on 12345 and never over ~/.citadel-agent.
//!
//! With `webtransport`, it answers pages on WebTransport alone (UDP 127.0.0.1:<port>, as the
//! shipped agent serves hosted pages), under a certificate kept in `<data dir>/loopback-wt`, and
//! prints the menu-bar link (`<port>.<hash>`) a page pins it by. No WebSocket then: a page that
//! reached it any other way would not reach it at all.
//!
//! Usage: cargo run -p citadel-internal-service-wasm-agent --example e2e_agent -- \
//!        <bind> <page origin> <data dir> [webtransport]

use citadel_internal_service::kernel::CitadelWorkspaceService;
use citadel_internal_service::{
    BrowserTransferRoot, StunServers, AGENT_SUPERVISOR, SERVER_RECONNECT,
};
use citadel_internal_service_connector::io_interface::browser::BrowserInterface;
use citadel_internal_service_connector::io_interface::local_owner::{
    ConnectionOwner, CONNECTION_OWNER_ENV,
};
use citadel_internal_service_connector::io_interface::origin_policy::OriginPolicy;
use citadel_internal_service_connector::io_interface::webtransport::certs::driver::{
    now_unix, CertDriver,
};
use citadel_internal_service_connector::io_interface::webtransport::certs::hex;
use citadel_internal_service_connector::io_interface::webtransport::certs::schedule::PRODUCTION;
use citadel_internal_service_connector::io_interface::webtransport::certs::store::FsCertStore;
use citadel_internal_service_connector::io_interface::webtransport::WebTransportInterface;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::prelude::*;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::Arc;

/// The STUN servers the in-page agents of the E2E are given (e2e/handover.mjs).
const STUN: &str = "127.0.0.1:25530,127.0.0.1:25531,127.0.0.1:25532";

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    citadel_sdk::logging::setup_log();
    let args: Vec<String> = std::env::args().skip(1).collect();
    let (bind, origin, dir, webtransport) = match args.as_slice() {
        [bind, origin, dir] => (bind, origin, dir, false),
        [bind, origin, dir, mode] if mode == "webtransport" => (bind, origin, dir, true),
        _ => return Err("usage: e2e_agent <bind> <page origin> <data dir> [webtransport]".into()),
    };
    if bind.ends_with(":12345") {
        return Err("12345 is the owner's agent's port".into());
    }
    let bind: SocketAddr = bind.parse()?;
    let dir = PathBuf::from(dir);
    std::fs::create_dir_all(&dir)?;
    let origins = OriginPolicy::parse(origin)?;
    let whose = std::env::var(CONNECTION_OWNER_ENV).ok();
    let owners = ConnectionOwner::resolve(whose.as_deref(), None)?.check()?;
    if !webtransport {
        let io =
            citadel_internal_service_connector::io_interface::websockets::WebSocketInterface::new(
                bind, origins, owners,
            )
            .await?;
        return serve(io, &dir, format!("ws://{bind}")).await;
    }
    let (driver, certs) = CertDriver::start(
        Arc::new(FsCertStore::open(dir.join("loopback-wt"))?),
        PRODUCTION,
        bind.port(),
        now_unix(),
    )?;
    let hash = hex(&certs.borrow().hashes()[0]);
    drop(tokio::spawn(driver.run()));
    let wt = WebTransportInterface::bind(bind.port(), origins, owners, certs, std::sync::Arc::new(citadel_internal_service_connector::io_interface::webtransport::tls::tls_rustls::crypto::aws_lc_rs::default_provider()))?;
    let io = BrowserInterface::new(None, Some(wt))?;
    serve(io, &dir, format!("wt://{bind} link {}.{hash}", bind.port())).await
}

async fn serve<T: IOInterface + Sync>(
    io: T,
    dir: &Path,
    on: String,
) -> Result<(), Box<dyn std::error::Error>> {
    let service = CitadelWorkspaceService::<T, StackedRatchet>::new(
        io,
        SERVER_RECONNECT,
        BrowserTransferRoot::at(dir.join("transfers")),
        citadel_internal_service::SystemLauncher::shared(),
        CertVerification::SelfSignedAccepted,
        // The e2e servers are reached by address; no hosted workspace is dialled here.
        citadel_internal_service::TenantHostSuffix::parse(".work.avarok.net")?,
    )
    .with_supervisor(AGENT_SUPERVISOR)
    .with_stop_on_signal();
    let mut builder = NodeBuilder::default();
    let backend = BackendType::Filesystem(dir.join("accounts").to_string_lossy().into_owned());
    citadel_internal_service::agent_node::configure(
        &mut builder,
        &service,
        &StunServers::parse(STUN)?,
        // As the E2E's in-page agents are given (e2e/drive.mjs DIRECT_PATH).
        DirectPathPolicy::CONSERVATIVE,
        backend,
        citadel_internal_service::agent_node::NO_WEBTRANSPORT_UNTIL_THE_EDGE,
    )
    .await?;
    println!("e2e agent on {on}, data in {}", dir.display());
    // A stop (SIGTERM, ctrl-c, an update) ends the node; its TURN allocations are released first.
    let node = builder.build(service)?;
    citadel_internal_service::stop::run_and_release(async move { node.await.map(drop) }).await?;
    Ok(())
}
