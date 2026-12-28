//! The loopback listener's TLS, built from the crypto provider its process chose rather than the
//! one wtransport would pick for itself (ring, with no post-quantum key exchange). The agent hands
//! in its one provider (citadel-workspace-internal-service/src/agent_tls.rs), so a browser that
//! offers X25519MLKEM768 gets it here as everywhere else in the agent.

use super::certs::ServedCerts;
use std::io;
use std::net::{Ipv4Addr, SocketAddr};
use std::sync::Arc;
use std::time::Duration;
use wtransport::tls::rustls::crypto::CryptoProvider;
use wtransport::tls::rustls::pki_types::{CertificateDer, PrivateKeyDer};
use wtransport::tls::rustls::{self, version::TLS13};
use wtransport::tls::WEBTRANSPORT_ALPN;

/// The rustls these listeners are built on, for callers naming a provider without depending on
/// wtransport themselves.
pub use wtransport::tls::rustls as tls_rustls;
use wtransport::ServerConfig;

/// The TLS 1.3 server config for `certs`' served certificate, on `provider`.
pub fn tls_config(
    certs: &ServedCerts,
    provider: Arc<CryptoProvider>,
) -> io::Result<rustls::ServerConfig> {
    let identity = certs.served.identity().map_err(io::Error::other)?;
    let chain: Vec<CertificateDer<'static>> = identity
        .certificate_chain()
        .as_slice()
        .iter()
        .map(|c| CertificateDer::from(c.der().to_vec()))
        .collect();
    let key = PrivateKeyDer::try_from(identity.private_key().secret_der().to_vec())
        .map_err(io::Error::other)?;
    let mut tls = rustls::ServerConfig::builder_with_provider(provider)
        .with_protocol_versions(&[&TLS13])
        .map_err(io::Error::other)?
        .with_no_client_auth()
        .with_single_cert(chain, key)
        .map_err(io::Error::other)?;
    tls.alpn_protocols = vec![WEBTRANSPORT_ALPN.to_vec()];
    Ok(tls)
}

/// First packets held while their port's owner is looked up; further ones are
/// dropped unanswered, and a client that means it sends again.
const MOST_UNANSWERED: usize = 256;

/// Where the listener binds: `port` on 127.0.0.1, never another address.
pub fn loopback(port: u16) -> SocketAddr {
    SocketAddr::from((Ipv4Addr::LOCALHOST, port))
}

/// The endpoint config: loopback `port`, `certs`' certificate on `provider`, and the session bounds.
pub fn server_config(
    port: u16,
    certs: &ServedCerts,
    provider: Arc<CryptoProvider>,
    keep_alive: Duration,
    max_idle: Duration,
) -> io::Result<ServerConfig> {
    let mut config = ServerConfig::builder()
        .with_bind_address(loopback(port))
        .with_custom_tls(tls_config(certs, provider)?)
        .keep_alive_interval(Some(keep_alive))
        .max_idle_timeout(Some(max_idle))
        .map_err(|e| io::Error::other(e.to_string()))?
        // A session stays on the port whose owner was checked (local_owner); a client that
        // changes port connects again.
        .allow_migration(false)
        .build();
    config.quic_config_mut().max_incoming(MOST_UNANSWERED);
    Ok(config)
}
