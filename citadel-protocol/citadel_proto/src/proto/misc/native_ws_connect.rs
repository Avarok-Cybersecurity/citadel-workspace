//! Native client dial of a Citadel server by WebSocket URL (`ws://` / `wss://`).

use std::io;
use std::sync::Arc;

use citadel_wire::exports::tokio_rustls::rustls::pki_types;
use citadel_wire::tls::client_config_to_tls_connector;

use crate::constants::TCP_CONN_TIMEOUT;
use crate::proto::misc::native_io::NativeClientConfig;
use crate::proto::misc::native_websocket::{WebSocketByteStream, WsTransport};
use crate::proto::misc::net::GenericNetworkStream;
use crate::proto::packet_processor::includes::Duration;
use crate::proto::peer::p2p_conn_handler::generic_error;

/// Connect to a Citadel server reached by a WebSocket URL.
///
/// No `FirstPacket` is read: the server's WebSocket listener sends none (the HTTP upgrade is the
/// negotiation), which is also what the wasm client does. For `wss://` the TLS handshake presents
/// the URL's host as SNI and verifies the edge's certificate with the node's client config — the
/// native roots by default, or the accept-any verifier under `insecure_skip_cert_verification`.
/// There is no downgrade: nothing the server sends can switch verification off. A connection that
/// requires a verified certificate refuses a `ws://` URL, which has no TLS to verify.
pub async fn c2s_connect_endpoint(
    timeout: Option<Duration>,
    endpoint: &citadel_io::WebSocketEndpoint,
    client_config: &NativeClientConfig,
    verification: citadel_io::CertVerification,
    ipv6_head_start: Duration,
) -> io::Result<GenericNetworkStream> {
    client_config.admits(verification)?;
    if verification.is_required() && !endpoint.is_secure() {
        return Err(super::native_connect::plaintext_refused());
    }
    citadel_io::time::timeout(
        timeout.unwrap_or(TCP_CONN_TIMEOUT),
        dial_endpoint(endpoint, client_config, ipv6_head_start),
    )
    .await
    .map_err(|_| {
        io::Error::new(
            io::ErrorKind::TimedOut,
            format!("timed out connecting to {endpoint}"),
        )
    })?
}

async fn dial_endpoint(
    endpoint: &citadel_io::WebSocketEndpoint,
    client_config: &NativeClientConfig,
    ipv6_head_start: Duration,
) -> io::Result<GenericNetworkStream> {
    let host = endpoint.host();
    log::trace!(target: "citadel", "C2S WebSocket connect to {endpoint}");
    // Every address the host resolves to, IPv6 first with its head start (plan 18.3).
    let addrs = citadel_io::egress::lookup_host_port(&host, endpoint.port()).await?;
    let (tcp, _) = super::family_race::dial_families(&addrs, ipv6_head_start, |addr| {
        citadel_io::egress::connect(addr)
    })
    .await?;
    citadel_wire::stream_tuning::tune_tcp_stream(&tcp)?;
    let peer_addr = tcp.peer_addr()?;
    let local_addr = tcp.local_addr()?;

    let transport = if endpoint.is_secure() {
        // The edge speaks HTTP; offer only HTTP/1.1, the one version a WebSocket upgrade runs on.
        let mut tls_config = (*client_config.config).clone();
        tls_config.alpn_protocols = vec![b"http/1.1".to_vec()];
        let server_name = pki_types::ServerName::try_from(host.clone())
            .map_err(|err| generic_error(format!("invalid TLS server name {host:?}: {err}")))?;
        let tls = client_config_to_tls_connector(Arc::new(tls_config))
            .connect(server_name, tcp)
            .await
            .map_err(|err| io::Error::new(io::ErrorKind::ConnectionRefused, err))?;
        WsTransport::ClientTls(Box::new(tls))
    } else {
        WsTransport::Plain(tcp)
    };

    let (ws, _response) = tokio_tungstenite::client_async(endpoint.as_str(), transport)
        .await
        .map_err(|err| {
            io::Error::new(
                io::ErrorKind::ConnectionRefused,
                format!("WebSocket upgrade to {endpoint} failed: {err}"),
            )
        })?;
    Ok(GenericNetworkStream::WebSocket(Box::new(
        WebSocketByteStream::new(ws, peer_addr, local_addr),
    )))
}

#[cfg(test)]
#[path = "native_ws_connect_tests.rs"]
mod tests;
