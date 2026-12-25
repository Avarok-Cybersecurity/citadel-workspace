//! The edge's QUIC server configuration, read from its certificate and key files, and re-read on
//! SIGHUP (deploy/turn installs a renewed certificate, then `systemctl reload wt-edge`).
//!
//! A reload swaps the configuration new connections are accepted with; sessions already open keep
//! theirs. A reload that cannot read or use the new files changes nothing: the edge goes on
//! serving the certificate it had, and says why.

use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use wtransport::config::Ipv6DualStackConfig;
use wtransport::endpoint::endpoint_side::Server;
use wtransport::Endpoint;

use crate::settings::TlsFiles;

/// Everything a server configuration is built from, so a reload builds the same one.
#[derive(Debug, Clone)]
pub struct ServerSetup {
    pub bind: SocketAddr,
    pub files: TlsFiles,
    pub idle_timeout: Duration,
    pub datagram_send_buffer: usize,
}

impl ServerSetup {
    /// Reads the files and builds the configuration, or says what is wrong with them.
    pub fn config(&self) -> Result<wtransport::ServerConfig, String> {
        let read = |path: &std::path::Path| {
            std::fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))
        };
        server_config(
            self.bind,
            &read(&self.files.cert)?,
            &read(&self.files.key)?,
            self.idle_timeout,
            self.datagram_send_buffer,
        )
    }
}

/// Re-reads the certificate into a running endpoint.
#[derive(Clone)]
pub struct Reloader {
    pub(crate) endpoint: Arc<Endpoint<Server>>,
    pub(crate) setup: ServerSetup,
}

impl Reloader {
    /// Swaps in the files' certificate, or keeps the old one and returns why not.
    pub fn reload(&self) -> Result<(), String> {
        let config = self.setup.config()?;
        self.endpoint
            .reload_config(config, false)
            .map_err(|e| format!("reload: {e}"))
    }
}

/// What the edge's listener admits: the SDK's `citadel_wire::pq_tls::BROWSER_WEBTRANSPORT`, which
/// this workspace does not compile (scripts/check-browser-webtransport-groups.mjs holds the two
/// equal). Post-quantum, and X25519 for a browser's WebTransport session, which offers no
/// post-quantum group; the NIST curves alone are refused (docs/plans/aws-lc-rs.md).
pub const LISTENER_GROUPS: [rustls::NamedGroup; 4] = [
    rustls::NamedGroup::MLKEM768,
    rustls::NamedGroup::MLKEM1024,
    rustls::NamedGroup::X25519MLKEM768,
    rustls::NamedGroup::X25519,
];

/// aws-lc-rs with exactly `groups`, each one of its post-quantum groups or X25519.
pub fn post_quantum(groups: &[rustls::NamedGroup]) -> Arc<rustls::crypto::CryptoProvider> {
    use rustls::crypto::aws_lc_rs::{default_provider, kx_group};
    let all = [
        kx_group::MLKEM768,
        kx_group::MLKEM1024,
        kx_group::X25519MLKEM768,
        kx_group::X25519,
    ];
    Arc::new(rustls::crypto::CryptoProvider {
        kx_groups: groups
            .iter()
            .filter_map(|name| all.iter().find(|g| g.name() == *name).copied())
            .collect(),
        ..default_provider()
    })
}

/// The QUIC server: the edge's certificate, TLS 1.3 with the WebTransport ALPN, the groups of
/// [`LISTENER_GROUPS`], and keep-alives so a quiet session's QUIC path stays open as
/// long as the relay's own idle cap allows, and a datagram send buffer of `datagram_send_buffer`
/// bytes. An IPv6 address is bound dual stack, so `[::]:443` takes IPv4 clients too.
pub fn server_config(
    bind: SocketAddr,
    cert_pem: &str,
    key_pem: &str,
    idle_timeout: Duration,
    datagram_send_buffer: usize,
) -> Result<wtransport::ServerConfig, String> {
    use rustls::pki_types::pem::PemObject;
    use rustls::pki_types::{CertificateDer, PrivateKeyDer};

    let chain = CertificateDer::pem_slice_iter(cert_pem.as_bytes())
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("the edge's certificate: {e}"))?;
    if chain.is_empty() {
        return Err("the edge's certificate file holds no certificate".into());
    }
    let key = PrivateKeyDer::from_pem_slice(key_pem.as_bytes())
        .map_err(|e| format!("the edge's key: {e}"))?;
    let mut tls = rustls::ServerConfig::builder_with_provider(post_quantum(&LISTENER_GROUPS))
        .with_protocol_versions(&[&rustls::version::TLS13])
        .map_err(|e| e.to_string())?
        .with_no_client_auth()
        .with_single_cert(chain, key)
        .map_err(|e| format!("the edge's certificate and key: {e}"))?;
    tls.alpn_protocols = vec![wtransport::tls::WEBTRANSPORT_ALPN.to_vec()];

    let builder = wtransport::ServerConfig::builder();
    let builder = match bind {
        SocketAddr::V6(v6) => builder.with_bind_address_v6(v6, Ipv6DualStackConfig::Allow),
        SocketAddr::V4(_) => builder.with_bind_address(bind),
    };
    // QUIC's own idle timer must outlast the relay's: the relay decides when a session is idle.
    let quic_idle = idle_timeout + Duration::from_secs(30);
    let mut transport = wtransport::config::QuicTransportConfig::default();
    transport.datagram_send_buffer_size(datagram_send_buffer);
    builder
        .with_custom_tls_and_transport(tls, transport)
        .keep_alive_interval(Some(Duration::from_secs(15)))
        .max_idle_timeout(Some(quic_idle))
        .map_err(|_| "EDGE_IDLE_TIMEOUT_SECS is too long for QUIC".to_string())
        .map(|b| b.build())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_datagram_send_buffer_is_the_one_configured_not_quics_default() {
        let identity = wtransport::Identity::self_signed(["localhost"]).unwrap();
        let cert = identity.certificate_chain().as_slice()[0].to_pem();
        let key = identity.private_key().to_secret_pem();
        let bind = SocketAddr::from(([127, 0, 0, 1], 0));
        let config = server_config(bind, &cert, &key, Duration::from_secs(60), 65_536).unwrap();
        let transport = format!("{:?}", config.quic_config().transport);
        assert!(
            transport.contains("datagram_send_buffer_size: 65536"),
            "{transport}"
        );
    }
}
