//! The agent's ONE TLS crypto backend: aws-lc-rs, with the hybrid post-quantum key exchange
//! X25519MLKEM768 offered first.
//!
//! rustls is built here with two providers (ring, which citadel_wire and wtransport also name,
//! and aws-lc-rs, which has ML-KEM), so it cannot choose a process default for itself: anything
//! that asks it to (`ClientConfig::builder()`, `ServerConfig::builder()`) panics unless one was
//! installed. `main` installs [`provider`] before any TLS is used, and what the agent builds
//! itself is handed the same provider explicitly: the browser transports (browser_transports.rs),
//! the identity pinning (citadel_wire's quic_identity reads the installed one), and the operator
//! dashboard's control-plane HTTPS, which takes the post-quantum group alone
//! ([`control_plane_tls`]).
//!
//! X25519 and the NIST curves stay in [`provider`] for the ends that cannot do ML-KEM yet: the
//! workspace server, whose rustls has ring alone (agent_tls_tests.rs proves it is still reached),
//! browsers without it, and clients that offer only the NIST curves (Windows' Schannel). The control plane is Cloudflare, which offers X25519MLKEM768, so its connection
//! refuses everything else.

use rustls::crypto::aws_lc_rs::{default_provider, kx_group};
use rustls::crypto::CryptoProvider;
use rustls::{ClientConfig, NamedGroup, RootCertStore};
use std::sync::Arc;

/// The agent's provider: aws-lc-rs, offering X25519MLKEM768 first, then the classical groups
/// every TLS 1.3 client has at least one of. It also serves the browser transports, and a client
/// whose stack offers only the NIST curves (Windows' Schannel, which the Windows agent's own
/// handshake smoke runs through curl) must still find a group in common.
pub fn provider() -> Arc<CryptoProvider> {
    Arc::new(CryptoProvider {
        kx_groups: vec![
            kx_group::X25519MLKEM768,
            kx_group::X25519,
            kx_group::SECP256R1,
            kx_group::SECP384R1,
        ],
        ..default_provider()
    })
}

/// The same backend with the post-quantum group alone: an end that cannot do ML-KEM is refused.
fn post_quantum_only() -> Arc<CryptoProvider> {
    Arc::new(CryptoProvider {
        kx_groups: vec![kx_group::X25519MLKEM768],
        ..default_provider()
    })
}

fn groups(provider: &CryptoProvider) -> Vec<NamedGroup> {
    provider.kx_groups.iter().map(|g| g.name()).collect()
}

/// Installs [`provider`] as the process default. Idempotent; fails if a different provider was
/// installed first, since then something chose for the agent.
pub fn install() -> Result<(), String> {
    let ours = provider();
    let want = groups(&ours);
    match CryptoProvider::install_default(Arc::unwrap_or_clone(ours)) {
        Ok(()) => Ok(()),
        Err(_) => match CryptoProvider::get_default() {
            Some(installed) if groups(installed) == want => Ok(()),
            _ => Err("a different TLS crypto provider was installed before the agent's own".into()),
        },
    }
}

/// TLS 1.3, X25519MLKEM768 only, verifying the server against `roots`.
pub fn post_quantum_client(roots: RootCertStore) -> Result<ClientConfig, String> {
    Ok(ClientConfig::builder_with_provider(post_quantum_only())
        .with_protocol_versions(&[&rustls::version::TLS13])
        .map_err(|e| format!("cannot configure post-quantum TLS: {e}"))?
        .with_root_certificates(roots)
        .with_no_client_auth())
}

/// The control plane's HTTPS (operator_key.rs): post-quantum only, against the web PKI roots.
pub fn control_plane_tls() -> Result<ClientConfig, String> {
    post_quantum_client(RootCertStore::from_iter(
        webpki_roots::TLS_SERVER_ROOTS.iter().cloned(),
    ))
}

#[cfg(test)]
#[path = "agent_tls_tests.rs"]
mod tests;
