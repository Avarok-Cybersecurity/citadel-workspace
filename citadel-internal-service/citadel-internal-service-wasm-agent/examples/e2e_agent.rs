//! The installed agent, for the handover E2E (e2e/handover.mjs): the same kernel the shipped
//! agent runs, on a WebSocket the E2E page's origin alone may open, over a filesystem backend in
//! a directory the run owns. Never on 12345 and never over ~/.citadel-agent.
//!
//! Usage: cargo run -p citadel-internal-service-wasm-agent --example e2e_agent -- \
//!        <ws bind> <page origin> <data dir>

use citadel_internal_service::kernel::CitadelWorkspaceService;
use citadel_internal_service::{
    BrowserTransferRoot, StunServers, AGENT_SUPERVISOR, SERVER_RECONNECT,
};
use citadel_internal_service_connector::io_interface::origin_policy::OriginPolicy;
use citadel_sdk::prelude::*;
use std::net::SocketAddr;
use std::path::PathBuf;

/// The STUN servers the in-page agents of the E2E are given (e2e/handover.mjs).
const STUN: &str = "127.0.0.1:25530,127.0.0.1:25531,127.0.0.1:25532";

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    citadel_sdk::logging::setup_log();
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [bind, origin, dir] = args.as_slice() else {
        return Err("usage: e2e_agent <ws bind> <page origin> <data dir>".into());
    };
    if bind.ends_with(":12345") {
        return Err("12345 is the owner's agent's port".into());
    }
    let bind: SocketAddr = bind.parse()?;
    let dir = PathBuf::from(dir);
    std::fs::create_dir_all(&dir)?;
    let service = CitadelWorkspaceService::<_, StackedRatchet>::new_websocket(
        bind,
        OriginPolicy::parse(origin)?,
        SERVER_RECONNECT,
        BrowserTransferRoot::at(dir.join("transfers")),
        citadel_internal_service::SystemLauncher::shared(),
        CertVerification::SelfSignedAccepted,
    )
    .await?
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
    println!("e2e agent on ws://{bind}, data in {}", dir.display());
    // A stop (SIGTERM, ctrl-c, an update) ends the node; its TURN allocations are released first.
    let node = builder.build(service)?;
    citadel_internal_service::stop::run_and_release(async move { node.await.map(drop) }).await?;
    Ok(())
}
