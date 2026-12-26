//! A workspace server whose kernel holds a push host, on a real node, and real agents talking to
//! it: what the push end-to-end tests run. Only the push host is the test's: it keeps targets
//! as the tenant object does, and records whom each new message's wake was sent to.

use crate::member_test_utils::{insert_user_with_role, join_root};
use crate::roles_fixture::MEMBER_ROLE_ID;
use async_trait::async_trait;
use citadel_internal_service::kernel::p2p_kex::{KexStores, MemoryPeerKeyStore};
use citadel_internal_service::kernel::CitadelWorkspaceService;
use citadel_internal_service::SERVER_RECONNECT;
use citadel_internal_service_connector::connector::{
    InternalServiceConnector, WrappedSink, WrappedStream,
};
use citadel_internal_service_connector::io_interface::tcp::TcpIOInterface;
use citadel_internal_service_test_common as agents;
use citadel_internal_service_test_common::node_settings::TestNode;
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use citadel_sdk::prelude::*;
use citadel_workspace_server_kernel::kernel::async_kernel::AsyncWorkspaceServerKernel;
use citadel_workspace_server_kernel::kernel::push_targets::{
    PushRefused, PushSubscriptionIn, PushTargetHost,
};
use citadel_workspace_server_kernel::WORKSPACE_ROOT_ID;
use futures::StreamExt;
use std::collections::BTreeMap;
use std::error::Error;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use uuid::Uuid;

pub type Sink = WrappedSink<TcpIOInterface>;
pub type Stream = WrappedStream<TcpIOInterface>;
pub type Kernel = AsyncWorkspaceServerKernel<StackedRatchet>;

/// How long any one answer may take: a pairing grant's sign-in is a few round trips.
pub const TIMEOUT: Duration = Duration::from_secs(60);
pub const PASSWORD: &str = "a push end-to-end password";

/// Push targets by (account, device), each the wake key it registered, and every wake sent.
#[derive(Default)]
pub struct RecordingPush {
    targets: Mutex<BTreeMap<(String, String), String>>,
    sent: Mutex<Vec<(String, String)>>,
}

#[async_trait]
impl PushTargetHost for RecordingPush {
    fn application_server_key(&self) -> String {
        "BAEC".to_string()
    }
    async fn register(&self, user: &str, sub: &PushSubscriptionIn) -> Result<(), PushRefused> {
        let key = (user.to_string(), sub.device_id.clone());
        let _ = self
            .targets
            .lock()
            .unwrap()
            .insert(key, sub.wake_key.clone());
        Ok(())
    }
    async fn unregister(&self, user: &str, device: &str) -> Result<(), PushRefused> {
        let _ = self
            .targets
            .lock()
            .unwrap()
            .remove(&(user.into(), device.into()));
        Ok(())
    }
    async fn forget_member(&self, user: &str) -> Result<(), PushRefused> {
        self.targets.lock().unwrap().retain(|(u, _), _| u != user);
        Ok(())
    }
}

impl RecordingPush {
    /// The devices of `user` holding a target, by id.
    pub fn devices(&self, user: &str) -> Vec<String> {
        let targets = self.targets.lock().unwrap();
        targets
            .keys()
            .filter(|(u, _)| u == user)
            .map(|(_, d)| d.clone())
            .collect()
    }

    /// A new message for `user`: a wake to each device holding a target, as the tenant object
    /// sends one per deposit. Returns the devices woken.
    pub fn new_message_for(&self, user: &str) -> Vec<String> {
        let woken = self.devices(user);
        let mut sent = self.sent.lock().unwrap();
        sent.extend(woken.iter().map(|d| (user.to_string(), d.clone())));
        woken
    }
}

/// The server: a workspace kernel with `push` as its host, the node's account store as its
/// published identities, on the first address `localhost` resolves to. Returns the address
/// agents dial and a handle on the kernel.
pub async fn start_push_server(
    push: Arc<RecordingPush>,
) -> Result<(String, Kernel), Box<dyn Error>> {
    let mut kernel = Kernel::with_workspace_master_password("a push end-to-end password").await?;
    kernel.set_push_targets(Some(push));
    let handle = kernel.clone();
    let first = tokio::net::lookup_host("localhost:0")
        .await?
        .next()
        .ok_or("no localhost")?;
    let listener = std::net::TcpListener::bind(first)?;
    let (node, addr) = agents::server_test_node_on_listener(kernel, listener, |_| {});
    drop(tokio::spawn(node));
    // The node starts the kernel (`on_start`), which makes the workspace in its store.
    let store = &handle.domain_operations.backend_tx_manager;
    for _ in 0..100 {
        tokio::time::sleep(Duration::from_millis(100)).await;
        let started = handle.node_remote.read().is_some();
        if started && matches!(store.get_workspace(WORKSPACE_ROOT_ID).await, Ok(Some(_))) {
            return Ok((format!("localhost:{}", addr.port()), handle));
        }
    }
    Err("the server never made its workspace".into())
}

/// Makes `user` a member of the workspace, which a push registration requires.
pub async fn make_member(kernel: &Kernel, user: &str) {
    insert_user_with_role(kernel, user, MEMBER_ROLE_ID).await;
    join_root(kernel, user).await;
}

/// One window on an agent: its socket, and the session it is signed in as.
pub struct End {
    pub sink: Sink,
    pub stream: Stream,
    pub cid: u64,
}

/// An agent keeping device standings (as the shipped agent does), its accounts under `store`.
pub async fn spawn_agent(store: &std::path::Path) -> Result<End, Box<dyn Error>> {
    let bind: SocketAddr = format!("127.0.0.1:{}", agents::get_free_port()).parse()?;
    let kernel = CitadelWorkspaceService::<_, StackedRatchet>::new_tcp(
        bind,
        SERVER_RECONNECT,
        agents::test_transfers(),
        agents::test_launcher(),
        agents::TEST_SERVER_CERTIFICATE,
        agents::test_tenant_hosts(),
    )
    .await?;
    let kex = KexStores {
        pins: Arc::new(MemoryPeerKeyStore::default()),
        standings: Arc::new(MemoryPeerKeyStore::default()),
        mailbox_keys: Arc::new(MemoryPeerKeyStore::default()),
    };
    let kex_identity = kernel.p2p_kex_identity(kex).await?;
    let mut builder = NodeBuilder::<StackedRatchet>::default();
    let node = agents::test_stun_servers()
        .apply(&mut builder)
        .with_backend(BackendType::Filesystem(
            store.to_string_lossy().into_owned(),
        ))
        .with_node_type(NodeType::Peer)
        .as_test_agent(&kernel)
        .with_p2p_kex_identity(kex_identity)
        .with_direct_path(citadel_sdk::prelude::DirectPathPolicy::CONSERVATIVE)
        .build(kernel)?;
    drop(tokio::spawn(node));
    tokio::time::sleep(Duration::from_millis(500)).await;
    let (sink, stream) = InternalServiceConnector::connect(bind).await?.split();
    Ok(End {
        sink,
        stream,
        cid: 0,
    })
}

/// The first answer `pick` takes.
pub async fn expect<T>(
    stream: &mut Stream,
    mut pick: impl FnMut(InternalServiceResponse) -> Option<T>,
) -> Result<T, Box<dyn Error>> {
    loop {
        let response = tokio::time::timeout(TIMEOUT, stream.next())
            .await?
            .ok_or("agent gone")?;
        if let Some(found) = pick(response) {
            return Ok(found);
        }
    }
}

/// Registers `username` at `server` and signs it in; the end then holds its session.
pub async fn register(end: &mut End, server: &str, username: &str) -> Result<(), Box<dyn Error>> {
    let request_id = Uuid::new_v4();
    agents::send(
        &mut end.sink,
        InternalServiceRequest::Register {
            resume_lifetime_s: None,
            request_id,
            server_addr: server.to_string(),
            full_name: "Push End To End".to_string(),
            username: username.to_string(),
            proposed_password: PASSWORD.as_bytes().to_vec().into(),
            connect_after_register: true,
            session_security_settings: default_session_security_settings(),
            server_password: None,
            admission_token: None,
        },
    )
    .await?;
    end.cid = expect(&mut end.stream, |r| match r {
        InternalServiceResponse::ConnectSuccess(s) => Some(Ok(s.cid)),
        InternalServiceResponse::RegisterFailure(f) => Some(Err(f.message)),
        InternalServiceResponse::ConnectFailure(f) => Some(Err(f.message)),
        _ => None,
    })
    .await??;
    Ok(())
}
