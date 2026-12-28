//! A test agent whose links resume by proof, and the link policy its graces come from.

use crate::agent_process::{hold_store, AgentProcess};
use crate::common;
use citadel_internal_service::kernel::p2p_kex::KexStores;
use citadel_internal_service::kernel::CitadelWorkspaceService;
use citadel_internal_service::{AGENT_SUPERVISOR, SERVER_RECONNECT};
use citadel_internal_service_test_common::node_settings::TestNode;
use citadel_sdk::prelude::*;
use std::error::Error;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use tokio::task::JoinHandle;

/// How often a node tries to heal a cut server link before its session ends.
#[derive(Clone, Copy, Debug)]
pub enum Heals {
    AsShipped,
    /// Once: its session ends two seconds after the cut, whether or not the server answers.
    Once,
}

/// The production links, keeping a lost session for `grace`.
pub(super) fn links(grace: Duration, heals: Heals) -> LinkManagerMode {
    let mut policy = PRODUCTION_LINK_POLICY;
    policy.reattach_grace = grace;
    if let Heals::Once = heals {
        policy.heal.max_attempts = Some(1);
    }
    let links = ManagedLinks::new(Arc::new(RuntimeClock::new()), policy);
    LinkManagerMode::Managed(links.expect("a grace is a policy the SDK accepts"))
}

/// As [`agent`], in a process of its own, which can end and start again on its store.
pub(super) async fn agent_process(
    store: PathBuf,
    hold: Duration,
    heals: Heals,
) -> Result<(SocketAddr, AgentProcess), Box<dyn Error>> {
    AgentProcess::start(move || agent(store, hold, heals)).await
}

/// A supervised agent over `store` that signs its key exchanges, so its links resume by proof.
pub(super) async fn agent(
    store: PathBuf,
    hold: Duration,
    heals: Heals,
) -> Result<(SocketAddr, JoinHandle<()>), Box<dyn Error>> {
    let bind: SocketAddr = format!("127.0.0.1:{}", common::get_free_port()).parse()?;
    let kernel = CitadelWorkspaceService::<_, StackedRatchet>::new_tcp(
        bind,
        SERVER_RECONNECT,
        common::test_transfers(),
        common::test_launcher(),
        common::TEST_SERVER_CERTIFICATE,
        common::test_tenant_hosts(),
    )
    .await?
    .with_supervisor(AGENT_SUPERVISOR);
    let backend = BackendType::Filesystem(store.to_string_lossy().into_owned());
    hold_store(&backend)?;
    let kex = KexStores::for_backend(&backend)?;
    let kex_identity = kernel.p2p_kex_identity(kex).await?;
    let node = common::test_stun_servers()
        .apply(&mut NodeBuilder::<StackedRatchet>::default())
        .with_direct_path(DirectPathPolicy::CONSERVATIVE)
        .with_backend(backend.clone())
        .with_node_type(NodeType::Peer)
        .with_insecure_skip_cert_verification()
        .as_restartable_test_agent(&kernel, &backend)
        .with_link_manager(links(hold, heals))
        .with_p2p_kex_identity(kex_identity)
        .build(kernel)?;
    let node = tokio::spawn(async move {
        let _ = node.await;
    });
    tokio::time::sleep(Duration::from_millis(500)).await;
    Ok((bind, node))
}
