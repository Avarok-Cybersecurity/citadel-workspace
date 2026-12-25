//! The agent's ONE TLS crypto backend: aws-lc-rs, post-quantum (docs/plans/aws-lc-rs.md).
//!
//! What the agent serves or dials itself takes its groups from `citadel_wire::pq_tls`:
//! - the browser loopback's wss bridge (legacy_wss_bridge.rs) serves [`loopback`]: X25519MLKEM768
//!   alone, the only post-quantum group browsers offer over TCP. A browser without it is refused,
//!   and the page tells its user to update the browser;
//! - the browser loopback's WebTransport (browser_transports.rs) serves [`loopback_webtransport`]:
//!   `pq_tls::BROWSER_WEBTRANSPORT`, since a browser's WebTransport session offers no post-quantum
//!   group and agrees X25519;
//! - the operator dashboard's control plane is Cloudflare, so [`control_plane_tls`] offers the
//!   same group alone;
//! - the SDK's own links (C2S, P2P) name theirs inside the SDK.
//!
//! rustls cannot choose a process default for itself here (`ClientConfig::builder()` panics unless
//! one was installed), so `main` installs [`process_default`] before any TLS is used. Only
//! third-party HTTPS reaches it now (the updater's GitHub and sigstore reads): X25519MLKEM768
//! first, with the classical groups for hosts that have no ML-KEM (Q8 of the plan, open).

use rustls::crypto::CryptoProvider;
use rustls::{ClientConfig, NamedGroup, RootCertStore};
use std::sync::Arc;

/// The browser loopback's provider: X25519MLKEM768 alone.
pub fn loopback() -> Arc<CryptoProvider> {
    citadel_wire::pq_tls::hybrid_only()
}

/// The browser loopback's WebTransport provider (`pq_tls::BROWSER_WEBTRANSPORT`).
pub fn loopback_webtransport() -> Arc<CryptoProvider> {
    citadel_wire::pq_tls::browser_webtransport()
}

/// The process default, for third-party HTTPS only (`pq_tls::THIRD_PARTY`).
pub fn process_default() -> Arc<CryptoProvider> {
    citadel_wire::pq_tls::third_party()
}

fn groups(provider: &CryptoProvider) -> Vec<NamedGroup> {
    citadel_wire::pq_tls::group_names(provider)
}

/// Installs [`process_default`]. Idempotent; fails if a different provider was installed first,
/// since then something chose for the agent.
pub fn install() -> Result<(), String> {
    let ours = process_default();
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
    Ok(
        ClientConfig::builder_with_provider(citadel_wire::pq_tls::hybrid_only())
            .with_protocol_versions(&[&rustls::version::TLS13])
            .map_err(|e| format!("cannot configure post-quantum TLS: {e}"))?
            .with_root_certificates(roots)
            .with_no_client_auth(),
    )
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
