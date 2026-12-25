//! Native client dial of a Citadel server's WebTransport route (`https://`).

use std::io;
use std::net::{Ipv4Addr, Ipv6Addr, SocketAddr, SocketAddrV6};
use std::pin::Pin;
use std::sync::Arc;

use wtransport::config::{DnsLookupFuture, DnsResolver, Ipv6DualStackConfig};
use wtransport::stream::BiStream;
use wtransport::{ClientConfig, Endpoint};

use super::native_io::NativeClientConfig;
use super::native_webtransport::WebTransportByteStream;
use super::net::GenericNetworkStream;
use crate::constants::TCP_CONN_TIMEOUT;
use crate::proto::packet_processor::includes::Duration;
use crate::proto::peer::p2p_conn_handler::generic_error;
use crate::proto::session_migrate::{WebTransportPath, WebTransportPathTrust};
use citadel_io::WebTransportTimings;
use wtransport::tls::Sha256Digest;

/// Dial the server known as `endpoint`: its WebTransport route raced against its WebSocket when
/// `config`'s routes name one (`route_race`), the WebSocket alone otherwise.
pub(crate) async fn c2s_connect_web(
    config: &NativeClientConfig,
    endpoint: &citadel_io::WebSocketEndpoint,
    verification: citadel_io::CertVerification,
    ipv6_head_start: std::time::Duration,
) -> io::Result<GenericNetworkStream> {
    let websocket = || {
        super::native_ws_connect::c2s_connect_endpoint(
            None,
            endpoint,
            config,
            verification,
            ipv6_head_start,
        )
    };
    let Some(routes) = &config.webtransport else {
        return websocket().await;
    };
    let Some(route) = routes.route_for(endpoint) else {
        return websocket().await;
    };
    let webtransport =
        c2s_connect_webtransport(None, &route, config, verification, routes.timings());
    let (stream, taken) =
        super::route_race::race(webtransport, websocket, routes.head_start()).await?;
    log::debug!(target: "citadel", "C2S to {endpoint} over {taken:?}");
    Ok(stream)
}

/// Connect to a Citadel server's WebTransport route and open the one stream the session runs on.
///
/// The server's certificate is verified exactly as for `wss://`: with the node's client config,
/// the native roots by default or the accept-any verifier under
/// `insecure_skip_cert_verification`, and a connection that requires verification refuses a
/// config that cannot verify.
pub async fn c2s_connect_webtransport(
    timeout: Option<Duration>,
    endpoint: &citadel_io::WebTransportEndpoint,
    client_config: &NativeClientConfig,
    verification: citadel_io::CertVerification,
    timings: WebTransportTimings,
) -> io::Result<GenericNetworkStream> {
    client_config.admits(verification)?;
    let tls = Tls::Custom(client_config);
    within(timeout, endpoint, dial(endpoint, tls, timings)).await
}

/// A migrate's WebTransport path (`MigratePath::WebTransport`): one stream of a session at
/// `path`, whose certificate is verified as the session's server's was, or must have one of the
/// pinned hashes.
pub(crate) async fn c2s_dial_path(
    client_config: NativeClientConfig,
    path: WebTransportPath,
    verification: citadel_io::CertVerification,
) -> io::Result<GenericNetworkStream> {
    let tls = match &path.trust {
        WebTransportPathTrust::WebPki => {
            client_config.admits(verification)?;
            Tls::Custom(&client_config)
        }
        WebTransportPathTrust::CertificateHashes(hashes) => Tls::Pinned(hashes),
    };
    let dialled = dial(&path.endpoint, tls, path.timings);
    within(None, &path.endpoint, dialled).await
}

async fn within(
    timeout: Option<Duration>,
    endpoint: &citadel_io::WebTransportEndpoint,
    dial: impl std::future::Future<Output = io::Result<GenericNetworkStream>>,
) -> io::Result<GenericNetworkStream> {
    citadel_io::time::timeout(timeout.unwrap_or(TCP_CONN_TIMEOUT), dial)
        .await
        .map_err(|_| {
            io::Error::new(
                io::ErrorKind::TimedOut,
                format!("timed out connecting to {endpoint}"),
            )
        })?
}

/// What the server's certificate is checked against.
pub(crate) enum Tls<'a> {
    /// The node's client config: its roots, or its accept-any verifier.
    Custom(&'a NativeClientConfig),
    /// A certificate whose SHA-256 is one of these.
    Pinned(&'a [[u8; 32]]),
}

/// A client of ours (`pq_tls::OUTBOUND`) accepting a certificate whose SHA-256 is in `hashes`.
fn pinned(hashes: &[[u8; 32]]) -> wtransport::tls::rustls::ClientConfig {
    use wtransport::tls::client::ServerHashVerification;
    let mut tls = wtransport::tls::rustls::ClientConfig::builder_with_provider(
        citadel_wire::pq_tls::outbound(),
    )
    .with_protocol_versions(&[&wtransport::tls::rustls::version::TLS13])
    .expect("aws-lc-rs supports TLS 1.3")
    .dangerous()
    .with_custom_certificate_verifier(Arc::new(ServerHashVerification::new(
        hashes.iter().map(|h| Sha256Digest::new(*h)),
    )))
    .with_no_client_auth();
    tls.alpn_protocols = vec![wtransport::tls::WEBTRANSPORT_ALPN.to_vec()];
    tls
}

async fn dial(
    endpoint: &citadel_io::WebTransportEndpoint,
    tls: Tls<'_>,
    timings: WebTransportTimings,
) -> io::Result<GenericNetworkStream> {
    log::trace!(target: "citadel", "C2S WebTransport connect to {endpoint}");
    let (connection, client, local_addr) = session_at(endpoint, tls, timings).await?;
    let opening = connection.open_bi().await.map_err(io::Error::other)?;
    let (send, recv) = opening.await.map_err(io::Error::other)?;
    let stream = WebTransportByteStream::new(
        BiStream::join((send, recv)),
        connection,
        Some(client),
        local_addr,
    );
    Ok(GenericNetworkStream::WebTransport(Box::new(stream)))
}

/// A WebTransport session at `endpoint`, its client endpoint and local address. Errors name the
/// host alone: a URL's path may be a credential (a datagram pair's token).
pub(crate) async fn session_at(
    endpoint: &citadel_io::WebTransportEndpoint,
    tls: Tls<'_>,
    timings: WebTransportTimings,
) -> io::Result<(
    wtransport::Connection,
    Endpoint<wtransport::endpoint::endpoint_side::Client>,
    SocketAddr,
)> {
    let host = endpoint.host();
    let destination = citadel_io::tokio::net::lookup_host((host.as_str(), endpoint.port()))
        .await?
        .next()
        .ok_or_else(|| generic_error(format!("{host} resolves to no address")))?;
    // The socket is of the destination's own family. A dual-stack socket would reach an IPv4
    // server as IPv4-mapped IPv6, and where the OS lets an IPv4 socket hold the same port (macOS
    // does), every reply goes to that socket instead: the dial hears nothing and times out.
    let builder = match destination {
        SocketAddr::V4(_) => {
            ClientConfig::builder().with_bind_address((Ipv4Addr::UNSPECIFIED, 0).into())
        }
        SocketAddr::V6(_) => ClientConfig::builder().with_bind_address_v6(
            SocketAddrV6::new(Ipv6Addr::UNSPECIFIED, 0, 0, 0),
            Ipv6DualStackConfig::Deny,
        ),
    };
    let builder = match tls {
        Tls::Custom(client_config) => {
            // HTTP/3 is the only protocol a WebTransport session runs on.
            let mut tls = (*client_config.config).clone();
            tls.alpn_protocols = vec![b"h3".to_vec()];
            builder.with_custom_tls(tls)
        }
        Tls::Pinned(hashes) => builder.with_custom_tls(pinned(hashes)),
    };
    let config = builder
        .keep_alive_interval(Some(timings.keep_alive))
        .max_idle_timeout(Some(timings.max_idle))
        .map_err(|err| generic_error(format!("WebTransport idle timeout: {err}")))?
        .dns_resolver(Resolved(destination))
        .build();
    let client = Endpoint::client(config)?;
    let local_addr = client.local_addr()?;
    let connection = client.connect(endpoint.as_str()).await.map_err(|err| {
        io::Error::new(
            io::ErrorKind::ConnectionRefused,
            format!("WebTransport session to {host} failed: {err}"),
        )
    })?;
    Ok((connection, client, local_addr))
}

/// The address the socket was bound for, so the session dials that one and not another the name
/// also resolves to, of a family the socket cannot reach.
#[derive(Debug)]
struct Resolved(SocketAddr);

impl DnsResolver for Resolved {
    fn resolve(&self, _: &str) -> Pin<Box<dyn DnsLookupFuture>> {
        let address = self.0;
        Box::pin(async move { Ok(Some(address)) })
    }
}
