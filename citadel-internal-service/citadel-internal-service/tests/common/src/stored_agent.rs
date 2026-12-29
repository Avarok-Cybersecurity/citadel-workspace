//! An agent on a filesystem store of its own, as an installed agent runs: an account registered
//! from it is the store's, and an agent started again on the store signs in to it by itself
//! (an unattended start-up file).

use crate::browser_caller::{BindableInterface, OwnTcp};
use crate::node_settings::TestNode;
use crate::{
    get_free_port, open_localhost_connection, test_launcher, test_stun_servers, test_tenant_hosts,
    test_transfers, TEST_SERVER_CERTIFICATE,
};
use citadel_internal_service::kernel::p2p_kex::KexStores;
use citadel_internal_service::kernel::CitadelWorkspaceService;
use citadel_internal_service::{ReconnectPolicy, SERVER_RECONNECT};
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use citadel_sdk::prelude::*;
use std::error::Error;
use std::net::SocketAddr;
use std::path::Path;
use std::time::Duration;
use uuid::Uuid;

/// How long a registration may take.
const REGISTERS_WITHIN: Duration = Duration::from_secs(90);

/// An agent as installed: it serves only the person it runs for.
pub type StoredAgent = CitadelWorkspaceService<OwnTcp, StackedRatchet>;

/// An agent's address, its service, and the task it runs in.
pub type Running = (SocketAddr, StoredAgent, tokio::task::JoinHandle<()>);

/// An agent on its own filesystem store at `store`, its device standings kept beside its accounts
/// as the shipped agent keeps them, configured by `configure`, for a server the test made.
pub async fn stored_agent(
    store: &Path,
    configure: impl FnOnce(StoredAgent) -> StoredAgent,
) -> Result<Running, Box<dyn Error>> {
    stored_agent_reconnecting(store, SERVER_RECONNECT, configure).await
}

/// [`stored_agent`], reconnecting a dropped session by `policy`.
pub async fn stored_agent_reconnecting(
    store: &Path,
    policy: ReconnectPolicy,
    configure: impl FnOnce(StoredAgent) -> StoredAgent,
) -> Result<Running, Box<dyn Error>> {
    stored_agent_taking(store, policy, TEST_SERVER_CERTIFICATE, configure).await
}

/// As [`stored_agent_reconnecting`], taking its server's certificate as `certificate` says.
pub async fn stored_agent_taking(
    store: &Path,
    policy: ReconnectPolicy,
    certificate: CertVerification,
    configure: impl FnOnce(StoredAgent) -> StoredAgent,
) -> Result<Running, Box<dyn Error>> {
    let addr: SocketAddr = format!("127.0.0.1:{}", get_free_port()).parse()?;
    let service = configure(StoredAgent::new(
        OwnTcp::bind(addr).await?,
        policy,
        test_transfers(),
        test_launcher(),
        certificate,
        test_tenant_hosts(),
    ));
    let backend = BackendType::Filesystem(store.to_string_lossy().into_owned());
    let mut builder = NodeBuilder::default();
    if !certificate.is_required() {
        let _ = builder.with_insecure_skip_cert_verification();
    }
    let kex = service
        .p2p_kex_identity(KexStores::for_backend(&backend)?)
        .await?;
    let node = test_stun_servers()
        .apply(&mut builder)
        .with_direct_path(DirectPathPolicy::CONSERVATIVE)
        .with_backend(backend.clone())
        .with_node_type(NodeType::Peer)
        // The same vault across the restart: the account registered first opens after.
        .as_restartable_test_agent(&service, &backend)
        .with_p2p_kex_identity(kex)
        .build(service.clone())?;
    let running = tokio::task::spawn(async move {
        let _ended = node.await;
    });
    tokio::time::sleep(Duration::from_millis(1000)).await;
    Ok((addr, service, running))
}

/// `username` registered at `server` with `password` from an agent on `store`, which then
/// stops: the account is the store's, as an installed agent's is.
pub async fn register_from_store(
    store: &Path,
    server: SocketAddr,
    username: &str,
    password: SecBuffer,
) -> Result<(), Box<dyn Error>> {
    let (addr, _service, running) = stored_agent(store, |service| service).await?;
    let (tx, mut rx) = open_localhost_connection(addr).await?;
    tx.send(InternalServiceRequest::Register {
        request_id: Uuid::new_v4(),
        server_addr: server.to_string(),
        full_name: username.to_string(),
        username: username.to_string(),
        proposed_password: password,
        session_security_settings: default_session_security_settings(),
        connect_after_register: false,
        server_password: None,
        admission_token: None,
        resume_lifetime_s: None,
    })?;
    loop {
        match tokio::time::timeout(REGISTERS_WITHIN, rx.recv())
            .await?
            .ok_or("closed")?
        {
            InternalServiceResponse::RegisterSuccess(_) => break,
            InternalServiceResponse::ServiceConnectionAccepted(_) => {}
            other => return Err(format!("{username} was not registered: {other:?}").into()),
        }
    }
    running.abort();
    Ok(())
}
