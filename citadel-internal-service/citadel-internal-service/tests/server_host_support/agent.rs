//! Restartable agents for the server-host and reconnect tests: each stores its accounts under a
//! directory it is given, so a new one started on it signs the same accounts in.

use citadel_internal_service_test_common as common;

use citadel_internal_service::kernel::CitadelWorkspaceService;
use citadel_internal_service::{ReconnectPolicy, SERVER_RECONNECT};
use citadel_internal_service_test_common::node_settings::TestNode;
use citadel_sdk::prelude::*;
use std::error::Error;
use std::net::SocketAddr;
use std::path::Path;
use std::time::Duration;
use tokio::task::JoinHandle;

/// An agent on a runtime of its own: ending it ends every task the agent started and waits for
/// the writes they had begun, as an agent process's exit does. Aborting a node does not: its
/// kernel's tasks go on writing to the store a restarted agent then opens.
pub struct AgentProcess {
    runtime: Option<tokio::runtime::Runtime>,
}

/// An agent storing its accounts under `store`, as a process of its own.
pub async fn start_agent_process(
    store: &Path,
) -> Result<(SocketAddr, AgentProcess), Box<dyn Error>> {
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()?;
    let store = store.to_path_buf();
    let started = runtime.spawn(async move {
        let started = spawn_agent(&store).await;
        started
            .map(|(bind, _node)| bind)
            .map_err(|err| err.to_string())
    });
    let bind = started.await??;
    let runtime = Some(runtime);
    Ok((bind, AgentProcess { runtime }))
}

impl AgentProcess {
    /// Ends the agent, once what it was writing is written.
    pub async fn exit(mut self) -> Result<(), Box<dyn Error>> {
        let runtime = self.runtime.take().ok_or("the agent has already exited")?;
        let ended = tokio::task::spawn_blocking(move || {
            runtime.shutdown_timeout(Duration::from_secs(10));
        });
        Ok(ended.await?)
    }
}

impl Drop for AgentProcess {
    fn drop(&mut self) {
        if let Some(runtime) = self.runtime.take() {
            runtime.shutdown_background();
        }
    }
}

/// An agent storing its accounts under `store`. Aborting the handle stops it.
pub async fn spawn_agent(store: &Path) -> Result<(SocketAddr, JoinHandle<()>), Box<dyn Error>> {
    spawn_agent_with(store, SERVER_RECONNECT).await
}

/// As `spawn_agent`, reconnecting dropped sessions by `policy`.
pub async fn spawn_agent_with(
    store: &Path,
    policy: ReconnectPolicy,
) -> Result<(SocketAddr, JoinHandle<()>), Box<dyn Error>> {
    spawn_agent_linked(store, policy, None).await
}

/// As `spawn_agent`, its protocol giving up a heal at its first attempt (`heal_once`): the
/// agent's own reconnect takes over a link its server cannot be reached on at once.
pub async fn spawn_agent_healing_once(
    store: &Path,
    policy: ReconnectPolicy,
) -> Result<(SocketAddr, JoinHandle<()>), Box<dyn Error>> {
    spawn_agent_linked(store, policy, Some(common::node_settings::heal_once())).await
}

async fn spawn_agent_linked(
    store: &Path,
    policy: ReconnectPolicy,
    links: Option<LinkManagerMode>,
) -> Result<(SocketAddr, JoinHandle<()>), Box<dyn Error>> {
    let bind: SocketAddr = format!("127.0.0.1:{}", common::get_free_port()).parse()?;
    let kernel = CitadelWorkspaceService::<_, StackedRatchet>::new_tcp(
        bind,
        policy,
        citadel_internal_service_test_common::test_transfers(),
        citadel_internal_service_test_common::test_launcher(),
        citadel_internal_service_test_common::TEST_SERVER_CERTIFICATE,
    )
    .await?;
    let backend = BackendType::Filesystem(store.to_string_lossy().into_owned());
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
