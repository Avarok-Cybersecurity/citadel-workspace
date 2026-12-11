//! The SDK node every Citadel agent runs, installed (service/src/main.rs) or in-page
//! (citadel-internal-service-wasm-agent): defined once, so the two cannot drift apart.

use crate::kernel::{p2p_kex, revfs_seed, CitadelWorkspaceService};
use crate::stun::StunServers;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::prelude::{
    BackendType, DirectPathPolicy, LinkManagerMode, MaxSecurityLevel, NodeBuilder, NodeType,
    Ratchet, SecurityLevel, WebSocketEndpoint, WebTransportRoutes, WebTransportTimings,
};
use std::time::Duration;

/// The owner's production maximum for the agent (2026-11-18); the SDK has no default.
const AGENT_MAX_SECURITY_LEVEL: SecurityLevel = SecurityLevel::Custom(10);

/// Gives `builder` the agent's node: a peer on `backend`, asking `stun_servers`, holding direct
/// P2P routes by `direct_path`, with the service's RE-VFS key source and P2P key-exchange identity
/// kept beside that backend. `webtransport` names where servers also answer WebTransport, raced
/// against their WebSocket on `Register`, `Connect` and the heal path's redial (R6); `None` dials
/// the WebSocket alone.
pub async fn configure<'a, T: IOInterface + Sync, R: Ratchet>(
    builder: &'a mut NodeBuilder<R>,
    service: &CitadelWorkspaceService<T, R>,
    stun_servers: &StunServers,
    direct_path: DirectPathPolicy,
    backend: BackendType,
    webtransport: Option<WebTransportRoutes>,
) -> Result<&'a mut NodeBuilder<R>, String> {
    let revfs_keys = service.revfs_key_source(revfs_seed::vault_for(&backend)?)?;
    let kex_identity = service
        .p2p_kex_identity(p2p_kex::KexStores::for_backend(&backend)?)
        .await?;
    let max_level =
        MaxSecurityLevel::new(AGENT_MAX_SECURITY_LEVEL).map_err(|err| err.to_string())?;
    let builder = stun_servers
        .apply(builder)
        .with_direct_path(direct_path)
        .with_backend(backend)
        .with_node_type(NodeType::Peer)
        .with_max_security_level(max_level)
        .with_link_manager(LinkManagerMode::production().map_err(|err| err.to_string())?)
        .with_revfs_key_source(revfs_keys)
        .with_p2p_kex_identity(kex_identity);
    if let Some(routes) = webtransport {
        let _ = builder.with_webtransport_routes(routes);
    }
    Ok(builder)
}

/// What every agent is given for `configure`'s `webtransport` until the hosted workspaces' edge
/// is deployed (open owner decision D1): no routes, so every server is dialled by its WebSocket,
/// as before R6. Deploying the edge replaces it with `tenant_webtransport_routes`.
pub const NO_WEBTRANSPORT_UNTIL_THE_EDGE: Option<WebTransportRoutes> = None;

/// Hosted workspaces' WebTransport routes, at their edge (`server_address::webtransport_route`):
/// WebTransport first, the WebSocket after `head_start` or as soon as WebTransport fails. No
/// agent is given these until the edge is deployed (open owner decision D1).
pub fn tenant_webtransport_routes(
    head_start: Duration,
    timings: WebTransportTimings,
) -> WebTransportRoutes {
    WebTransportRoutes::new(
        |endpoint: &WebSocketEndpoint| crate::kernel::server_address::webtransport_route(endpoint),
        head_start,
        timings,
    )
}
