//! The native server's ONE TLS crypto backend: ring, installed as the process default by `main`
//! before any TLS is used.
//!
//! rustls picks a process default by itself only when exactly one of its providers is compiled
//! in. The server image builds its binary in a workspace whose members' normal dependencies are
//! unified into it (docker/workspace-server/citadel-workspace-internal-service.Cargo.docker.toml
//! says why), and the agent enables aws-lc-rs for its post-quantum control plane. With both
//! compiled in, every `ServerConfig::builder()` panicked and the server never started. Naming the
//! provider here makes the server's choice its own, whatever a sibling crate links.

use rustls::crypto::{ring, CryptoProvider};

/// Installs ring as the process default. Idempotent; fails if a different provider was installed
/// first, since then something chose for the server.
pub fn install() -> Result<(), String> {
    let ours = ring::default_provider();
    let want = groups(&ours);
    match CryptoProvider::install_default(ours) {
        Ok(()) => Ok(()),
        Err(_) => match CryptoProvider::get_default() {
            Some(installed) if groups(installed) == want => Ok(()),
            _ => {
                Err("a different TLS crypto provider was installed before the server's own".into())
            }
        },
    }
}

fn groups(provider: &CryptoProvider) -> Vec<rustls::NamedGroup> {
    provider.kx_groups.iter().map(|g| g.name()).collect()
}
