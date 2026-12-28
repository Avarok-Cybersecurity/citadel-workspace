//! Restartable agents for the server-host and reconnect tests: each stores its accounts under a
//! directory it is given, so a new one started on it signs the same accounts in.

use citadel_internal_service_test_common as common;

use crate::agent_process::{hold_store, AgentProcess};

use citadel_internal_service::kernel::kept_sessions::SessionShelf;
use citadel_internal_service::kernel::CitadelWorkspaceService;
use citadel_internal_service::{ReconnectPolicy, SERVER_RECONNECT};
use citadel_internal_service_test_common::node_settings::TestNode;
use citadel_sdk::prelude::*;
use std::error::Error;
use std::net::SocketAddr;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;
use tokio::task::JoinHandle;

/// An agent storing its accounts under `store`, as a process of its own.
pub async fn start_agent_process(
    store: &Path,
) -> Result<(SocketAddr, AgentProcess), Box<dyn Error>> {
    let store = store.to_path_buf();
    AgentProcess::start(move || async move { spawn_agent(&store).await }).await
}

/// An agent storing its accounts under `store`. Aborting the handle does not end it: its store
/// stays held until the test ends (`hold_store`); a test restarting it uses `start_agent_process`.
pub async fn spawn_agent(store: &Path) -> Result<(SocketAddr, JoinHandle<()>), Box<dyn Error>> {
    spawn_agent_with(store, SERVER_RECONNECT).await
}

/// As `spawn_agent`, reconnecting dropped sessions by `policy`.
pub async fn spawn_agent_with(
    store: &Path,
    policy: ReconnectPolicy,
) -> Result<(SocketAddr, JoinHandle<()>), Box<dyn Error>> {
    spawn_agent_linked(store, policy, None, None).await
}

/// As `spawn_agent`, keeping its sessions on `shelf` and signing them in again when it starts,
/// as the in-page agent does.
pub async fn spawn_agent_keeping(
    store: &Path,
    shelf: Arc<dyn SessionShelf>,
) -> Result<(SocketAddr, JoinHandle<()>), Box<dyn Error>> {
    spawn_agent_linked(store, SERVER_RECONNECT, None, Some(shelf)).await
}

/// As `spawn_agent`, its protocol giving up a heal at its first attempt (`heal_once`): the
/// agent's own reconnect takes over a link its server cannot be reached on at once.
pub async fn spawn_agent_healing_once(
    store: &Path,
    policy: ReconnectPolicy,
) -> Result<(SocketAddr, JoinHandle<()>), Box<dyn Error>> {
    spawn_agent_linked(
        store,
        policy,
        Some(common::node_settings::heal_once()),
        None,
    )
    .await
}

async fn spawn_agent_linked(
    store: &Path,
    policy: ReconnectPolicy,
    links: Option<LinkManagerMode>,
    shelf: Option<Arc<dyn SessionShelf>>,
) -> Result<(SocketAddr, JoinHandle<()>), Box<dyn Error>> {
    let bind: SocketAddr = format!("127.0.0.1:{}", common::get_free_port()).parse()?;
    let kernel = CitadelWorkspaceService::<_, StackedRatchet>::new_tcp(
        bind,
        policy,
        citadel_internal_service_test_common::test_transfers(),
        citadel_internal_service_test_common::test_launcher(),
        citadel_internal_service_test_common::TEST_SERVER_CERTIFICATE,
        citadel_internal_service_test_common::test_tenant_hosts(),
    )
    .await?;
    let kernel = match shelf {
        Some(shelf) => kernel.with_kept_sessions(shelf),
        None => kernel,
    };
    let backend = BackendType::Filesystem(store.to_string_lossy().into_owned());
    hold_store(&backend)?;
    let mut builder = NodeBuilder::<StackedRatchet>::default();
    let node = common::test_stun_servers()
        .apply(&mut builder)
        .with_direct_path(DirectPathPolicy::CONSERVATIVE)
        .with_backend(backend.clone())
        .with_node_type(NodeType::Peer)
        .as_restartable_test_agent(&kernel, &backend);
    if let Some(links) = links {
        let _ = node.with_link_manager(links);
    }
    let node = node.build(kernel)?;
    let handle = tokio::spawn(async move {
        let _ = node.await;
    });
    tokio::time::sleep(Duration::from_millis(500)).await;
    Ok((bind, handle))
}
