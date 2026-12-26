use citadel_internal_service::kernel::revfs_seed::MemoryRevfsVault;
use citadel_internal_service::kernel::{CitadelWorkspaceService, RatchetType};
use citadel_internal_service::StunServers;
use citadel_internal_service_connector::io_interface::local_owner::OwnerCheck;
use citadel_internal_service_connector::io_interface::origin_policy::OriginPolicy;
use citadel_internal_service_connector::io_interface::websockets::WebSocketInterface;
use citadel_sdk::prefabs::server::empty::EmptyKernel;
use citadel_sdk::prelude::*;
use std::net::{SocketAddr, TcpListener};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    // Initialize logging
    env_logger::init();

    println!("🚀 Starting Citadel Internal Service with WebSocket support...");

    // 1. Start the Citadel server (for client registration)
    let server_listener = TcpListener::bind("127.0.0.1:0")?;
    let server_addr = server_listener.local_addr()?;
    println!("📡 Citadel server listening on {}", server_addr);

    let stun_servers = StunServers::parse(
        "stun.cloudflare.com:3478,stun1.l.google.com:19302,stun4.l.google.com:19302",
    )?;
    let server_node = stun_servers
        .apply(&mut NodeBuilder::<RatchetType>::default())
        .with_direct_path(citadel_sdk::prelude::PRODUCTION_DIRECT_PATH_POLICY)
        .with_node_type(NodeType::Server(server_addr))
        .with_path_policy(citadel_internal_service::path_policy::every_path_policy()?)
        // An example server on this machine: the SDK's limits for a localhost server.
        .with_server_limits(citadel_sdk::test_common::localhost_server_limits())
        // An example server has no identity key: the test id, as its limits are the test ones.
        .with_server_id(citadel_sdk::test_common::TEST_SERVER_ID)
        .with_max_security_level(MaxSecurityLevel::new(SecurityLevel::Custom(10))?)
        .with_link_manager(LinkManagerMode::production()?)
        .with_insecure_skip_cert_verification()
        .with_underlying_protocol(ServerMode::OrderedReliable(
            NativeOrderedReliableConfig::from_std_listener(server_listener)?,
        ))
        .build(EmptyKernel::default())?;

    tokio::task::spawn(async move {
        if let Err(e) = server_node.await {
            eprintln!("❌ Citadel server error: {}", e);
        }
    });

    // 2. Start the WebSocket internal service
    let websocket_addr: SocketAddr = "127.0.0.1:8080".parse()?;
    let websocket_interface =
        WebSocketInterface::new(websocket_addr, OriginPolicy::Any, OwnerCheck::same_user()?)
            .await?;

    println!("✅ WebSocket server listening on {}", websocket_addr);
    println!("📡 Clients should register with server: {}", server_addr);
    println!("📡 WebSocket clients connect to: {}", websocket_addr);
    println!("📡 Ready for client connections...\n");

    // Write server configuration to file for test consumption
    let config = format!(
        r#"{{
        "server_addr": "{}",
        "websocket_addr": "{}"
    }}"#,
        server_addr, websocket_addr
    );
    std::fs::write("server_config.json", config)?;

    // Create the CitadelWorkspaceService with WebSocket interface
    let service = CitadelWorkspaceService::<_, RatchetType>::new(
        websocket_interface,
        citadel_internal_service::SERVER_RECONNECT,
        citadel_internal_service::BrowserTransferRoot::in_system_temp_dir(),
        citadel_internal_service::SystemLauncher::shared(),
        // The example's own server is self-signed.
        citadel_sdk::prelude::CertVerification::SelfSignedAccepted,
        citadel_internal_service::TenantHostSuffix::parse(".work.avarok.net")?,
    );
    let revfs_keys = service.revfs_key_source(std::sync::Arc::new(MemoryRevfsVault::default()))?;
    let kex_identity = service
        .p2p_kex_identity(
            citadel_internal_service::kernel::p2p_kex::KexStores::for_backend(
                &BackendType::InMemory,
            )?,
        )
        .await?;

    // Build and run the internal service node
    let internal_service_node = stun_servers
        .apply(&mut NodeBuilder::default())
        .with_direct_path(citadel_sdk::prelude::PRODUCTION_DIRECT_PATH_POLICY)
        .with_node_type(NodeType::Peer)
        .with_backend(BackendType::InMemory)
        .with_max_security_level(MaxSecurityLevel::new(SecurityLevel::Custom(10))?)
        .with_link_manager(LinkManagerMode::production()?)
        .with_revfs_key_source(revfs_keys)
        .with_p2p_kex_identity(kex_identity)
        .with_insecure_skip_cert_verification()
        .build(service)?;

    // Run the internal service node
    internal_service_node.await?;

    Ok(())
}
