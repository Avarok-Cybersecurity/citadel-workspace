//! Helpers for the identity tests: an agent holding an identity, and workspace servers that
//! answer the `ServerIdentityChallenge` with a key the test can swap.
//!
//! The server and the codec speak the workspace protocol's JSON for the two messages
//! (`{"Request":{"ServerIdentityChallenge":{"nonce":[…]}}}` and
//! `{"Response":{"ServerIdentity":{"domain","pk","sig"}}}`), which the shipped codec gets from
//! `citadel-workspace-types` in the parent repository; this repository does not depend on it.

use citadel_identity::{canonical_domain, fingerprint, server_id, ServerKey};
use citadel_internal_service::kernel::identity::{
    IdentityConfig, MemoryIdentityStore, MonotonicClock, SignLimits,
};
use citadel_internal_service::kernel::p2p_kex::{KexStores, MemoryPeerKeyStore, PeerKeyStore};
use citadel_internal_service::kernel::CitadelWorkspaceService;
use citadel_internal_service::MessengerConfig;
use citadel_internal_service_connector::connector::{InternalServiceConnector, WrappedSink};
use citadel_internal_service_connector::io_interface::tcp::TcpIOInterface;
use citadel_internal_service_test_common as common;
use citadel_internal_service_test_common::node_settings::TestNode;
use citadel_sdk::prefabs::server::client_connect_listener::ClientConnectListenerKernel;
use citadel_sdk::prelude::*;
use citadel_user::auth::pq::admission::AdmissionPolicy;
use futures::StreamExt;
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::error::Error;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;
use tokio::task::JoinHandle;

pub use crate::support::{expect, Stream};

pub const UNLOCK: &str = "a long unlock passphrase";

mod codec;
mod front;
pub mod p2p;
mod requests;
pub use codec::{JsonCodec, NoFetch};
pub use front::spawn_front;
pub use requests::*;

/// A server answering every challenge with the key `seed` currently holds.
pub struct ChallengeServer {
    /// The name it is dialled and signs under.
    pub addr: String,
    /// Where it actually listens.
    pub bound: SocketAddr,
    pub seed: Arc<Mutex<[u8; 32]>>,
    pub task: JoinHandle<()>,
    /// The node, once somebody signed in.
    remote: Arc<Mutex<Option<NodeRemote<StackedRatchet>>>>,
}

impl ChallengeServer {
    pub fn fp(&self) -> String {
        fingerprint(ServerKey::from_seed(&self.seed.lock()).public_key())
    }

    /// Ends the server as its host does, so another can open its store.
    pub async fn stop(self) {
        let remote = self.remote.lock().clone().expect("somebody signed in");
        remote.shutdown().await.expect("shutdown");
        tokio::time::timeout(Duration::from_secs(30), self.task)
            .await
            .expect("the server did not stop")
            .expect("server task");
    }
}

/// On a fresh port of the first address `localhost` resolves to. With `named_port`, the server
/// is reached through a front on that port (`spawn_front`) and signs under its name.
pub async fn spawn_challenge_server(
    named_port: Option<u16>,
    seed: Arc<Mutex<[u8; 32]>>,
) -> Result<ChallengeServer, Box<dyn Error>> {
    spawn_challenge_server_admitting(named_port, seed, None).await
}

/// As [`spawn_challenge_server`], and with `admission` every fresh sign-in needs its token.
pub async fn spawn_challenge_server_admitting(
    named_port: Option<u16>,
    seed: Arc<Mutex<[u8; 32]>>,
    admission: Option<Arc<dyn AdmissionPolicy>>,
) -> Result<ChallengeServer, Box<dyn Error>> {
    spawn_challenge_server_with(named_port, seed, |builder| {
        let _ = builder.with_server_misc_settings(ServerMiscSettings {
            admission,
            ..common::pq::pq_server_misc()
        });
    })
    .await
}

/// As [`spawn_challenge_server`], its node set up further by `configure`.
pub async fn spawn_challenge_server_with(
    named_port: Option<u16>,
    seed: Arc<Mutex<[u8; 32]>>,
    configure: impl FnOnce(&mut NodeBuilder<StackedRatchet>),
) -> Result<ChallengeServer, Box<dyn Error>> {
    let first = tokio::net::lookup_host("localhost:0")
        .await?
        .next()
        .ok_or("localhost resolves to nothing")?;
    let listener = std::net::TcpListener::bind(first)?;
    let port = named_port.unwrap_or(listener.local_addr()?.port());
    let addr = format!("localhost:{port}");
    let domain = canonical_domain(&addr)?;
    let answering = seed.clone();
    let remote = Arc::new(Mutex::new(None));
    let heard = remote.clone();
    let kernel = ClientConnectListenerKernel::new(
        move |conn: CitadelClientServerConnection<StackedRatchet>| {
            let (seed, domain) = (answering.clone(), domain.clone());
            *heard.lock() = Some(conn.remote.remote().clone());
            async move {
                let cid = conn.cid;
                let (mut sink, mut stream) = conn.split();
                while let Some(frame) = stream.next().await {
                    let Ok(value) = serde_json::from_slice::<Value>(frame.as_ref()) else {
                        continue;
                    };
                    let Some(nonce) =
                        value["Request"]["ServerIdentityChallenge"]["nonce"].as_array()
                    else {
                        continue;
                    };
                    let nonce: Vec<u8> = nonce
                        .iter()
                        .filter_map(|n| n.as_u64())
                        .map(|n| n as u8)
                        .collect();
                    let nonce: [u8; 32] = nonce.try_into().expect("a 32-byte nonce");
                    let key = ServerKey::from_seed(&seed.lock());
                    let answer = json!({"Response": {"ServerIdentity": {
                        "domain": domain.as_str(),
                        "pk": key.public_key().as_bytes().to_vec(),
                        "sig": key.sign_challenge(&domain, cid, &nonce),
                    }}});
                    sink.send(serde_json::to_vec(&answer).unwrap()).await?;
                }
                Ok(())
            }
        },
    );
    let bound = listener.local_addr()?;
    // As a real server: its sessions resume under the key it first answers with.
    let resumes_under = server_id(ServerKey::from_seed(&seed.lock()).public_key());
    let (server, _) = common::server_test_node_on_listener(
        Box::new(kernel) as Box<dyn NetKernel<StackedRatchet>>,
        listener,
        |builder| {
            let _ = builder.with_server_id(citadel_sdk::prelude::ServerId::new(resumes_under));
            configure(builder);
        },
    );
    let task = tokio::spawn(async move {
        let _ = server.await;
    });
    Ok(ChallengeServer {
        addr,
        bound,
        seed,
        task,
        remote,
    })
}

/// An agent holding an identity (in memory), its accounts under `store`, its peers' identity
/// keys pinned in memory.
pub async fn spawn_identity_agent(
    store: &std::path::Path,
) -> Result<(SocketAddr, JoinHandle<()>), Box<dyn Error>> {
    spawn_identity_agent_pinning(store, Arc::new(MemoryPeerKeyStore::default())).await
}

/// `spawn_identity_agent`, its peers' identity keys pinned in `pins`.
pub async fn spawn_identity_agent_pinning(
    store: &std::path::Path,
    pins: Arc<dyn PeerKeyStore>,
) -> Result<(SocketAddr, JoinHandle<()>), Box<dyn Error>> {
    let standings = Arc::new(MemoryPeerKeyStore::default());
    let mailbox_keys = Arc::new(MemoryPeerKeyStore::default());
    spawn_identity_agent_with(
        store,
        KexStores {
            pins,
            standings,
            mailbox_keys,
        },
        None,
    )
    .await
}

/// `spawn_identity_agent`, keeping its pins and device standings in `kex`, running a device
/// messenger per session when `messenger` is given.
pub async fn spawn_identity_agent_with(
    store: &std::path::Path,
    kex: KexStores,
    messenger: Option<MessengerConfig>,
) -> Result<(SocketAddr, JoinHandle<()>), Box<dyn Error>> {
    let bind: SocketAddr = format!("127.0.0.1:{}", common::get_free_port()).parse()?;
    let kernel = CitadelWorkspaceService::<_, StackedRatchet>::new_tcp(
        bind,
        citadel_internal_service::SERVER_RECONNECT,
        common::test_transfers(),
        common::test_launcher(),
        common::TEST_SERVER_CERTIFICATE,
        common::test_tenant_hosts(),
    )
    .await?
    .with_identity(IdentityConfig {
        store: Arc::new(MemoryIdentityStore::default()),
        well_known: Arc::new(NoFetch),
        codec: Arc::new(JsonCodec),
        unlock_idle: Duration::from_secs(3600),
        sign_limits: SignLimits::PROTOCOL,
        clock: Arc::new(MonotonicClock),
    });
    let kernel = match messenger {
        Some(config) => kernel.with_messenger(config)?,
        None => kernel,
    };
    let kex_identity = kernel.p2p_kex_identity(kex).await?;
    // The vault follows the store, as the binary's does, so an agent restarted on it opens
    // what the last one wrote.
    let backend = BackendType::Filesystem(store.to_string_lossy().into_owned());
    crate::agent_process::hold_store(&backend)?;
    let mut builder = NodeBuilder::<StackedRatchet>::default();
    let node = common::test_stun_servers()
        .apply(&mut builder)
        .with_direct_path(citadel_sdk::prelude::DirectPathPolicy::CONSERVATIVE)
        .with_backend(backend.clone())
        .with_node_type(NodeType::Peer)
        .as_restartable_test_agent(&kernel, &backend)
        .with_p2p_kex_identity(kex_identity)
        .build(kernel)?;
    let handle = tokio::spawn(async move {
        let _ = node.await;
    });
    tokio::time::sleep(Duration::from_millis(500)).await;
    Ok((bind, handle))
}

pub type Sink = WrappedSink<TcpIOInterface>;

pub async fn open(agent: SocketAddr) -> Result<(Sink, Stream), Box<dyn Error>> {
    Ok(InternalServiceConnector::connect(agent).await?.split())
}
