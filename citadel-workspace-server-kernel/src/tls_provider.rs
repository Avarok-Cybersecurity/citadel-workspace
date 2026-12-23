//! The native server's ONE TLS crypto backend: aws-lc-rs, installed as the process default by
//! `main` before any TLS is used (docs/plans/aws-lc-rs.md).
//!
//! The server's own listeners name their providers inside the SDK (`citadel_wire::pq_tls`), so
//! the process default serves only HTTPS to third-party hosts (Turnstile's siteverify):
//! `pq_tls::third_party`, the hybrid post-quantum group first. Installing it also keeps
//! `ServerConfig::builder()` from panicking, as it did when two providers were compiled in and
//! rustls could not choose one.

use rustls::crypto::CryptoProvider;
use std::sync::Arc;

/// Installs `pq_tls::third_party` as the process default. Idempotent; fails if a different
/// provider was installed first, since then something chose for the server.
pub fn install() -> Result<(), String> {
    let ours = citadel_wire::pq_tls::third_party();
    let want = citadel_wire::pq_tls::group_names(&ours);
    match CryptoProvider::install_default(Arc::unwrap_or_clone(ours)) {
        Ok(()) => Ok(()),
        Err(_) => match CryptoProvider::get_default() {
            Some(installed) if citadel_wire::pq_tls::group_names(installed) == want => Ok(()),
            _ => {
                Err("a different TLS crypto provider was installed before the server's own".into())
            }
        },
    }
}
