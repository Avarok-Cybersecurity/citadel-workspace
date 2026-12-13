//! LEGACY WSS BRIDGE: temporary; removed in one commit when the owner ends the bridge.
//!
//! Hosted pages reach this agent over WebTransport (browser_transports.rs). UIs, menu-bar apps
//! and agents released earlier (0.15.22 and before) dial `wss://local.avarok.net:12345`, so
//! until they have updated the agent keeps answering that address on TCP, TLS only, under the
//! certificate below (the connector's `legacy_wss_bridge`).
//!
//! The key below is in every binary, which is why this is temporary: anyone can have the
//! certificate revoked. It authorises a handshake for a name that resolves only to loopback;
//! the agent's authorisation is its handshake guards (Host pinned to this name, exact Origin).
//!
//! Removal: delete this file, `tls/local.avarok.net.{crt,key}.pem`, the `websocket` member in
//! browser_transports.rs, renew-agent-tls.yml, and the connector's bridge (its module doc lists
//! its own part). See the PR notes for the UI half.

use citadel_internal_service_connector::io_interface::legacy_wss_bridge::LegacyWssBridge;
use citadel_internal_service_connector::io_interface::origin_policy::OriginPolicy;
use citadel_internal_service_connector::io_interface::websockets::WebSocketInterface;
use std::net::SocketAddr;

const BUILTIN_TLS_CERT: &[u8] = include_bytes!("../tls/local.avarok.net.crt.pem");
const BUILTIN_TLS_KEY: &[u8] = include_bytes!("../tls/local.avarok.net.key.pem");
/// The one Host the bridge admits: the certificate's name, with the bound port.
const BRIDGE_TLS_NAME: &str = "local.avarok.net";

/// The bridge listener on TCP `bind`.
pub(crate) async fn bind(
    bind: SocketAddr,
    origins: OriginPolicy,
) -> std::io::Result<WebSocketInterface> {
    let bridge = LegacyWssBridge::new(BUILTIN_TLS_CERT, BUILTIN_TLS_KEY, BRIDGE_TLS_NAME)?;
    WebSocketInterface::new_legacy_wss_bridge(bind, origins, bridge).await
}
