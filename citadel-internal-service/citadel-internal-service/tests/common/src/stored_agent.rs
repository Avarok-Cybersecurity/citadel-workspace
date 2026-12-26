//! An agent on a filesystem store of its own, as an installed agent runs: an account registered
//! from it is the store's, and an agent started again on the store signs in to it by itself
//! (an unattended start-up file).

use crate::node_settings::TestNode;
use crate::{
    get_free_port, open_localhost_connection, test_launcher, test_stun_servers, test_tenant_hosts,
    test_transfers, TestService, TEST_SERVER_CERTIFICATE,
};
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

/// An agent on its own filesystem store at `store`, configured by `configure`.
pub async fn stored_agent(
    store: &Path,
    configure: impl FnOnce(TestService) -> TestService,
) -> Result<(SocketAddr, TestService, tokio::task::JoinHandle<()>), Box<dyn Error>> {
    stored_agent_reconnecting(store, SERVER_RECONNECT, configure).await
}

/// [`stored_agent`], reconnecting a dropped session by `policy`.
pub async fn stored_agent_reconnecting(
    store: &Path,
    policy: ReconnectPolicy,
    configure: impl FnOnce(TestService) -> TestService,
) -> Result<(SocketAddr, TestService, tokio::task::JoinHandle<()>), Box<dyn Error>> {
    let addr: SocketAddr = format!("127.0.0.1:{}", get_free_port()).parse()?;
    let service = configure(
        TestService::new_tcp(
            addr,
            policy,
            test_transfers(),
            test_launcher(),
            TEST_SERVER_CERTIFICATE,
            test_tenant_hosts(),
        )
        .await?,
    );
    let backend = BackendType::Filesystem(store.to_string_lossy().into_owned());
    let node = test_stun_servers()
        .apply(&mut NodeBuilder::default())
        .with_direct_path(DirectPathPolicy::CONSERVATIVE)
        .with_backend(backend.clone())
        .with_node_type(NodeType::Peer)
        .with_insecure_skip_cert_verification()
        // The same vault across the restart: the account registered first opens after.
        .as_restartable_test_agent(&service, &backend)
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
