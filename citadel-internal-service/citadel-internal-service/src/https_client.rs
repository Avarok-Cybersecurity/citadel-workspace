//! The one way this crate builds an HTTPS client (the updater, `.well-known` identity discovery,
//! an app's host egress). reqwest has no TLS provider of its own here, so each client carries
//! rustls on `citadel_wire::pq_tls::third_party()` with Mozilla's roots, and none depends on a
//! process default having been installed first.

/// A reqwest builder whose TLS is already set: X25519MLKEM768 first, TLS 1.2 and 1.3, Mozilla's
/// roots.
pub fn builder() -> Result<reqwest::ClientBuilder, String> {
    let roots = rustls::RootCertStore {
        roots: webpki_roots::TLS_SERVER_ROOTS.to_vec(),
    };
    let tls = rustls::ClientConfig::builder_with_provider(citadel_wire::pq_tls::third_party())
        .with_safe_default_protocol_versions()
        .map_err(|e| format!("the HTTPS client's TLS: {e}"))?
        .with_root_certificates(roots)
        .with_no_client_auth();
    Ok(reqwest::Client::builder().use_preconfigured_tls(tls))
}

#[cfg(test)]
mod tests {
    /// No test in this crate installs a process-default provider, so a client built on reqwest's
    /// own TLS setup would panic here ("No provider set").
    #[test]
    fn a_client_starts_without_a_process_default_provider() {
        assert!(rustls::crypto::CryptoProvider::get_default().is_none());
        super::builder().unwrap().build().unwrap();
    }
}
