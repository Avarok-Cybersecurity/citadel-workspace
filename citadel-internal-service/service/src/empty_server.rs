use citadel_internal_service::stun::{StunServers, STUN_SERVERS_ENV};
use citadel_sdk::prefabs::server::empty::EmptyKernel;
use citadel_sdk::prelude::{
    BackendType, LinkManagerMode, MaxSecurityLevel, NodeBuilder, NodeType, SecurityLevel, ServerId,
    StackedRatchet,
};
use std::error::Error;
use std::net::SocketAddr;
use structopt::StructOpt;

#[tokio::main]
async fn main() -> Result<(), Box<dyn Error>> {
    citadel_sdk::logging::setup_log();
    let opts: Options = Options::from_args();
    // Required, as for the agent: the SDK has no default STUN list.
    let stun_servers = StunServers::resolve(
        std::env::var(STUN_SERVERS_ENV).ok().as_deref(),
        opts.stun_servers.as_deref(),
    )?;
    let service = EmptyKernel::<StackedRatchet>::default();
    let mut builder = NodeBuilder::default();
    let mut builder = stun_servers
        .apply(&mut builder)
        .with_direct_path(citadel_sdk::prelude::PRODUCTION_DIRECT_PATH_POLICY)
        .with_backend(BackendType::InMemory)
        .with_node_type(NodeType::server(opts.bind)?)
        .with_path_policy(citadel_internal_service::path_policy::every_path_policy()?)
        // The agent's maximum, so every level an agent offers is one this server builds.
        .with_max_security_level(MaxSecurityLevel::new(SecurityLevel::Custom(10))?)
        .with_link_manager(LinkManagerMode::production()?)
        .with_server_id(server_id(&opts.server_id)?);

    if opts.dangerous.unwrap_or(false) {
        builder = builder.with_insecure_skip_cert_verification()
    }

    builder.build(service)?.await?;

    Ok(())
}

#[derive(Debug, StructOpt)]
#[structopt(
    name = "citadel-service-bin",
    about = "Used for running a local service for citadel applications"
)]
struct Options {
    #[structopt(short, long)]
    bind: SocketAddr,
    #[structopt(short, long)]
    dangerous: Option<bool>,
    /// Three comma-separated STUN servers as host:port (no scheme). Required;
    /// `INTERNAL_SERVICE_STUN_SERVERS` env var overrides this.
    #[structopt(long)]
    stun_servers: Option<String>,
    /// The id this server's sessions resume under: 64 hex digits, the digest of its long-term
    /// identity key (`citadel_identity::server_id`). Required; there is no default.
    #[structopt(long)]
    server_id: String,
}

fn server_id(hex: &str) -> Result<ServerId, Box<dyn Error>> {
    let digits: Vec<u8> = hex
        .as_bytes()
        .chunks(2)
        .map(|pair| {
            std::str::from_utf8(pair)
                .ok()
                .and_then(|p| u8::from_str_radix(p, 16).ok())
        })
        .collect::<Option<_>>()
        .ok_or("--server-id must be hex digits")?;
    let digest: [u8; 32] = digits
        .try_into()
        .map_err(|_| "--server-id must be 64 hex digits (32 bytes)")?;
    Ok(ServerId::new(digest))
}
