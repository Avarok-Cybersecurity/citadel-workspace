//! The one way this crate builds an HTTPS client (the updater, `.well-known` identity discovery,
//! an app's host egress). reqwest has no TLS provider of its own here, so each client carries
//! `citadel_wire::pq_tls::third_party_client()`, and none depends on a process default having
//! been installed first.

/// A reqwest builder whose TLS is already set: `pq_tls::third_party_client()`.
pub fn builder() -> Result<reqwest::ClientBuilder, String> {
    let tls = citadel_wire::pq_tls::third_party_client()
        .map_err(|e| format!("the HTTPS client's TLS: {e}"))?;
    Ok(reqwest::Client::builder().use_preconfigured_tls(tls))
}

#[cfg(test)]
mod tests {
    /// No test in this crate installs a process-default provider, so a client built on reqwest's
    /// own TLS setup would panic here ("No provider set").
    #[test]
    fn a_client_starts_without_a_process_default_provider() {
        super::builder().unwrap().build().unwrap();
    }
}
