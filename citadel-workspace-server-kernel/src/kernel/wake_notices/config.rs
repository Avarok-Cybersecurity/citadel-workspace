//! `[wake]` in kernel.toml: how long a notice's link lives and how often one member may wake
//! another. Every key is required, with no default; a server without the table does not start
//! (PCND).

use citadel_sdk::prelude::NetworkError;
use citadel_workspace_types::secure_links::SECURE_LINK_MAX_TTL_MS;
use serde::Deserialize;

#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct WakeConfig {
    /// How long a wake notice's link opens its item, in seconds (owner decision W4: 86400).
    pub link_ttl_seconds: u64,
    /// Notices one member may send another at once, before the pair's limit applies.
    pub per_pair_burst: u32,
    /// Seconds for one more notice to the same member to become available.
    pub per_pair_refill_seconds: u64,
    /// Notices one member may send in an hour, to everyone together.
    pub per_sender_per_hour: u32,
}

/// What the kernel mints wake links with.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct WakeLinkPolicy {
    pub link_ttl_ms: u64,
}

/// How often notices may be sent (`rules::decide`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct WakeLimits {
    pub per_pair_burst: u32,
    pub per_pair_refill_ms: u64,
    pub per_sender_per_hour: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct WakePolicy {
    pub link: WakeLinkPolicy,
    pub limits: WakeLimits,
}

const KEYS: &str =
    "link_ttl_seconds, per_pair_burst, per_pair_refill_seconds and per_sender_per_hour";

/// The policy `config` states, or why the server must not start.
pub fn resolve(config: Option<&WakeConfig>) -> Result<WakePolicy, NetworkError> {
    let c = config
        .ok_or_else(|| NetworkError::msg(format!("[wake] must be set in kernel.toml: {KEYS}")))?;
    let link_ttl_ms = c.link_ttl_seconds.saturating_mul(1000);
    if link_ttl_ms == 0 || link_ttl_ms > SECURE_LINK_MAX_TTL_MS {
        return Err(NetworkError::msg(format!(
            "[wake] link_ttl_seconds is {}: it must be above 0 and at most {} (30 days), the \
             longest any secure link lives",
            c.link_ttl_seconds,
            SECURE_LINK_MAX_TTL_MS / 1000
        )));
    }
    let per_pair_refill_ms = c.per_pair_refill_seconds.saturating_mul(1000);
    if c.per_pair_burst == 0 || per_pair_refill_ms == 0 || c.per_sender_per_hour == 0 {
        return Err(NetworkError::msg(
            "[wake] per_pair_burst, per_pair_refill_seconds and per_sender_per_hour must all be \
             above 0: a limit of 0 would refuse every notice",
        ));
    }
    Ok(WakePolicy {
        link: WakeLinkPolicy { link_ttl_ms },
        limits: WakeLimits {
            per_pair_burst: c.per_pair_burst,
            per_pair_refill_ms,
            per_sender_per_hour: c.per_sender_per_hour,
        },
    })
}
