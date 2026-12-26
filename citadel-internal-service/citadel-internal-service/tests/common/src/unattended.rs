//! Agents on their own filesystem stores, as an unattended (start-up file) agent runs: started,
//! stopped and started again over the same store.

use crate::node_settings::TestNode;
use crate::{
    get_free_port, open_localhost_connection, test_launcher, test_stun_servers, test_tenant_hosts,
    test_transfers, TestService, TEST_SERVER_CERTIFICATE,
};
use citadel_internal_service::kernel::p2p_kex::KexStores;
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use citadel_sdk::prelude::*;
use std::error::Error;
use std::net::SocketAddr;
use std::path::Path;
use std::time::Duration;
use uuid::Uuid;

pub const WAIT: Duration = Duration::from_secs(90);

/// The test's password for `username`.
pub fn password(username: &str) -> SecBuffer {
    SecBuffer::from(format!("secret of {username}").into_bytes())
}

/// An agent on its own filesystem store at `store`, its device standings kept beside its accounts
/// as the shipped agent keeps them, configured by `configure`.
pub async fn agent(
    store: &Path,
    configure: impl FnOnce(TestService) -> TestService,
) -> Result<(SocketAddr, TestService, tokio::task::JoinHandle<()>), Box<dyn Error>> {
    let addr: SocketAddr = format!("127.0.0.1:{}", get_free_port()).parse()?;
    let service = configure(
        TestService::new_tcp(
            addr,
            citadel_internal_service::SERVER_RECONNECT,
            test_transfers(),
            test_launcher(),
            TEST_SERVER_CERTIFICATE,
            test_tenant_hosts(),
        )
        .await?,
    );
    let backend = BackendType::Filesystem(store.to_string_lossy().into_owned());
    let kex = service
        .p2p_kex_identity(KexStores::for_backend(&backend)?)
        .await?;
    let node = test_stun_servers()
        .apply(&mut NodeBuilder::default())
        .with_direct_path(DirectPathPolicy::CONSERVATIVE)
        .with_backend(backend.clone())
        .with_node_type(NodeType::Peer)
        .with_insecure_skip_cert_verification()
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

/// `username` registered from an agent on `store`, which then stops: the account is the
/// store's, as an installed agent's is.
pub async fn register(
    store: &Path,
    server: SocketAddr,
    username: &str,
) -> Result<(), Box<dyn Error>> {
    let (addr, _service, running) = agent(store, |service| service).await?;
    let (tx, mut rx) = open_localhost_connection(addr).await?;
    tx.send(InternalServiceRequest::Register {
        request_id: Uuid::new_v4(),
        server_addr: server.to_string(),
        full_name: username.to_string(),
        username: username.to_string(),
        proposed_password: password(username),
        session_security_settings: default_session_security_settings(),
        connect_after_register: false,
        server_password: None,
        admission_token: None,
        resume_lifetime_s: None,
    })?;
    loop {
        match tokio::time::timeout(WAIT, rx.recv())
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

/// The cid of `service`'s session signed in as `username`, if it holds one.
pub fn cid_of(service: &TestService, username: &str) -> Option<u64> {
    let sessions = service.server_connection_map.read();
    sessions
        .iter()
        .find(|(_, conn)| conn.username == username)
        .map(|(cid, _)| *cid)
}
