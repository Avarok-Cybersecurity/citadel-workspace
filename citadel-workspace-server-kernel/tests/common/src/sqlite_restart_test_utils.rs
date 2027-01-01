//! A kernel on a real node over the SQLite backend production uses (`docker-compose.production.yml`),
//! for the tests that prove what is kept across a restart: stop it, and boot another on the same
//! file. Every other kernel test runs on the in-memory test store, which a second kernel cannot see.

use crate::production_client::{registration, run_client};
use citadel_internal_service_test_common::node_settings::TestNode;
use citadel_sdk::prelude::*;
use citadel_sdk::prelude::{LegacyRegistration, ServerLimits};
use citadel_workspace_server_kernel::kernel::async_kernel::AsyncWorkspaceServerKernel;
use citadel_workspace_server_kernel::server_limits::production_server_limits;
use citadel_workspace_server_kernel::WORKSPACE_ROOT_ID;
use std::time::Duration;

pub type Kernel = AsyncWorkspaceServerKernel<StackedRatchet>;

/// A kernel serving on a fresh port over the SQLite file at `db`, once it has initialised;
/// `configure` sets it up before the node starts.
pub async fn boot(
    db: &std::path::Path,
    configure: impl FnOnce(&mut Kernel),
) -> (Kernel, tokio::task::JoinHandle<()>) {
    boot_at(free_addr(), db, production_server_limits(), configure).await
}

/// As `boot`, serving on `addr` under `limits`, for a test whose clients connect.
pub async fn boot_at(
    addr: std::net::SocketAddr,
    db: &std::path::Path,
    limits: ServerLimits,
    configure: impl FnOnce(&mut Kernel),
) -> (Kernel, tokio::task::JoinHandle<()>) {
    let mut kernel = Kernel::with_workspace_master_password("restart-test-password")
        .await
        .expect("kernel");
    configure(&mut kernel);
    let handle = kernel.clone();

    let mut builder = DefaultNodeBuilder::default();
    builder
        .with_stun_servers(citadel_sdk::test_common::LOCALHOST_STUN_SERVERS)
        .with_direct_path(citadel_sdk::prelude::DirectPathPolicy::CONSERVATIVE)
        .with_path_policy(citadel_sdk::test_common::localhost_path_policy())
        .with_node_type(NodeType::server(addr).expect("server node type"))
        .with_server_id(citadel_sdk::test_common::TEST_SERVER_ID)
        .with_server_limits(limits)
        .with_backend(BackendType::sql(format!(
            "sqlite://{}?mode=rwc",
            db.display()
        )))
        .as_test_node();
    let node = builder.build(kernel).expect("server node");
    let task = tokio::spawn(async move {
        let _ = node.await;
    });

    for _ in 0..200 {
        let backend = &handle.domain_operations.backend_tx_manager;
        if !backend.is_test_mode()
            && matches!(backend.get_workspace(WORKSPACE_ROOT_ID).await, Ok(Some(_)))
        {
            return (handle, task);
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("the kernel never initialised its backend");
}

pub async fn stop(kernel: Kernel, task: tokio::task::JoinHandle<()>) {
    let remote = kernel.node_remote.read().clone().expect("a running node");
    remote.shutdown().await.expect("shutdown");
    tokio::time::timeout(Duration::from_secs(30), task)
        .await
        .expect("the node did not stop")
        .expect("node task");
}

pub fn free_addr() -> std::net::SocketAddr {
    std::net::TcpListener::bind("127.0.0.1:0")
        .and_then(|l| l.local_addr())
        .expect("free port")
}

/// Production's limits, but taking the account of a client that registers with a typed password:
/// this server has no post-quantum sign-in configured.
pub fn taking_typed_passwords() -> ServerLimits {
    ServerLimits {
        legacy_registration: LegacyRegistration::Accepted {
            concurrent_hashes: std::num::NonZeroUsize::MIN,
        },
        ..production_server_limits()
    }
}

/// Register `username` with the server on `addr`, and wait until it is a member of the workspace.
pub async fn register(kernel: &Kernel, addr: std::net::SocketAddr, username: &str) {
    run_client(registration(addr, username), |_conn| async { Ok(()) }).await;
    let backend = &kernel.domain_operations.backend_tx_manager;
    for _ in 0..100 {
        let root = backend.get_workspace(citadel_workspace_server_kernel::WORKSPACE_ROOT_ID);
        let root = root.await.expect("read").expect("root");
        if root.members.iter().any(|member| member == username) {
            return;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    panic!("{username} never became a member");
}
