//! The agents of the identity tests: one that serves only the person it runs for, unless a test
//! says otherwise.

use super::*;
use citadel_internal_service_test_common::browser_caller::{BindableInterface, OwnTcp};

/// An agent whose windows reach it as the installed one's do.
pub type OwnAgent = CitadelWorkspaceService<OwnTcp, StackedRatchet>;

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
    let identity = Arc::new(MemoryIdentityStore::default());
    spawn_identity_agent_for::<OwnTcp>(store, identity, kex, messenger).await
}

/// `spawn_identity_agent`, its agent `configured` so.
pub async fn spawn_identity_agent_configured(
    store: &std::path::Path,
    configured: impl FnOnce(OwnAgent) -> OwnAgent,
) -> Result<(SocketAddr, JoinHandle<()>), Box<dyn Error>> {
    let identity = Arc::new(MemoryIdentityStore::default());
    let kex = KexStores {
        pins: Arc::new(MemoryPeerKeyStore::default()),
        standings: Arc::new(MemoryPeerKeyStore::default()),
        mailbox_keys: Arc::new(MemoryPeerKeyStore::default()),
    };
    spawn_configured::<OwnTcp>(store, identity, kex, None, configured).await
}

/// `spawn_identity_agent_with`, its identity in `identity`, its clients reaching it over `I`.
pub async fn spawn_identity_agent_for<I: BindableInterface>(
    store: &std::path::Path,
    identity: Arc<dyn IdentityStore>,
    kex: KexStores,
    messenger: Option<MessengerConfig>,
) -> Result<(SocketAddr, JoinHandle<()>), Box<dyn Error>> {
    spawn_configured::<I>(store, identity, kex, messenger, |agent| agent).await
}

async fn spawn_configured<I: BindableInterface>(
    store: &std::path::Path,
    identity: Arc<dyn IdentityStore>,
    kex: KexStores,
    messenger: Option<MessengerConfig>,
    configured: impl FnOnce(
        CitadelWorkspaceService<I, StackedRatchet>,
    ) -> CitadelWorkspaceService<I, StackedRatchet>,
) -> Result<(SocketAddr, JoinHandle<()>), Box<dyn Error>> {
    let bind: SocketAddr = format!("127.0.0.1:{}", common::get_free_port()).parse()?;
    let kernel = CitadelWorkspaceService::<_, StackedRatchet>::new(
        I::bind(bind).await?,
        citadel_internal_service::SERVER_RECONNECT,
        common::test_transfers(),
        common::test_launcher(),
        common::TEST_SERVER_CERTIFICATE,
        common::test_tenant_hosts(),
    )
    .with_identity(IdentityConfig {
        store: identity,
        well_known: Arc::new(NoFetch),
        codec: Arc::new(JsonCodec),
        unlock_idle: Duration::from_secs(3600),
        sign_limits: SignLimits::PROTOCOL,
        clock: Arc::new(MonotonicClock),
    });
    let kernel = configured(kernel);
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
