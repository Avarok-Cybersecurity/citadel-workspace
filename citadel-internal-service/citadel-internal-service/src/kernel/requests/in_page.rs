//! How the in-page agent names a server it registers or recovers at.

use crate::kernel::server_address::ServerAddress;
use citadel_sdk::prelude::WebSocketEndpoint;

/// The browser reaches every server by WebSocket, so an `ip:port` becomes the URL it is dialled
/// at, `ws://ip:port/`. The account then records that URL (the SDK's server endpoint), so the
/// installed agent, which dials TCP for an address, dials the same WebSocket after a handover.
#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
pub(crate) async fn as_dialled(address: ServerAddress) -> Result<ServerAddress, String> {
    let host_port = match address {
        ServerAddress::WebSocket(endpoint) => return Ok(ServerAddress::WebSocket(endpoint)),
        ServerAddress::HostPort(host_port) => host_port,
    };
    let addr = crate::rt::lookup_host(&host_port)
        .await
        .map_err(|err| format!("could not resolve {host_port}: {err}"))?
        .next()
        .ok_or_else(|| format!("{host_port} resolved to no addresses"))?;
    WebSocketEndpoint::parse(&format!("ws://{addr}/"))
        .map(ServerAddress::WebSocket)
        .map_err(|err| err.into_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn an_address_is_dialled_as_its_websocket_url_and_a_url_as_given() {
        let dialled = as_dialled(ServerAddress::HostPort("127.0.0.1:25662".into())).await;
        let url = WebSocketEndpoint::parse("ws://127.0.0.1:25662/").unwrap();
        assert_eq!(dialled, Ok(ServerAddress::WebSocket(url.clone())));
        assert_eq!(
            as_dialled(ServerAddress::WebSocket(url.clone())).await,
            Ok(ServerAddress::WebSocket(url))
        );
    }
}
