//! `[wake]` in kernel.toml. Every key is required, with no default; a server without the table
//! does not start (PCND).

use citadel_sdk::prelude::NetworkError;
use citadel_workspace_types::secure_links::SECURE_LINK_MAX_TTL_MS;
use serde::Deserialize;

#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct WakeConfig {
    /// How long a wake notice's link opens its item, in seconds (owner decision W4: 86400).
    pub link_ttl_seconds: u64,
}

/// What the kernel mints wake links with.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct WakeLinkPolicy {
    pub link_ttl_ms: u64,
}

/// The policy `config` states, or why the server must not start.
pub fn resolve(config: Option<&WakeConfig>) -> Result<WakeLinkPolicy, NetworkError> {
    let c = config
        .ok_or_else(|| NetworkError::msg("[wake] must be set in kernel.toml: link_ttl_seconds"))?;
    let link_ttl_ms = c.link_ttl_seconds.saturating_mul(1000);
    if link_ttl_ms == 0 || link_ttl_ms > SECURE_LINK_MAX_TTL_MS {
        return Err(NetworkError::msg(format!(
            "[wake] link_ttl_seconds is {}: it must be above 0 and at most {} (30 days), the \
             longest any secure link lives",
            c.link_ttl_seconds,
            SECURE_LINK_MAX_TTL_MS / 1000
        )));
    }
    Ok(WakeLinkPolicy { link_ttl_ms })
}
