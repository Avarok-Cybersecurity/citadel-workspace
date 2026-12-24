//! The client the external IP lookup (`async_ip`) uses. Its TLS is `pq_tls::third_party_client`, so
//! it depends neither on which reqwest features another crate in the build turns on nor on a
//! process-default provider having been installed (reqwest has no provider of its own here).

use std::sync::OnceLock;

/// Built once and shared, as `async_ip::get_default_client` is.
pub(crate) fn lookup_client() -> Result<reqwest::Client, async_ip::IpRetrieveError> {
    static SHARED: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    SHARED
        .get_or_init(build)
        .clone()
        .map_err(async_ip::IpRetrieveError::ip_retrieve)
}

fn build() -> Result<reqwest::Client, String> {
    let tls = crate::pq_tls::third_party_client().map_err(|e| e.to_string())?;
    reqwest::Client::builder()
        .use_preconfigured_tls(tls)
        // The shared client outlives any one runtime, and a pooled connection belongs to the
        // runtime that opened it, so no connection is kept idle for a later lookup to reuse.
        .pool_max_idle_per_host(0)
        .build()
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    /// Nothing in this crate's tests installs a process default, so a client on reqwest's own
    /// TLS setup would panic here ("No provider set").
    #[test]
    fn the_lookup_client_starts_without_a_process_default_provider() {
        super::build().unwrap();
    }
}
