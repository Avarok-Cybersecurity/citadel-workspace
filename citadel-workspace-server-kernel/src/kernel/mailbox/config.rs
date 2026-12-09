//! `[mailbox]` in kernel.toml: how long the mailbox keeps an item and how much it holds. Every
//! key is required and none may be 0; a server without the table does not start (PCND).

use citadel_multipath::server::{MailboxLimits, Quota};
use citadel_sdk::prelude::NetworkError;
use serde::Deserialize;

#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct MailboxConfig {
    /// The longest an item waits for its device, in ms; a sender's TTL is clamped to it (M2).
    pub max_ttl_ms: u64,
    /// The largest key a device may publish, in bytes (a signed ML-KEM-768 key).
    pub max_key_bytes: u64,
    /// The most items one take answers with.
    pub max_take: u32,
    /// Items one device's mailbox holds.
    pub device_items: u64,
    /// Encoded bytes one device's mailbox holds.
    pub device_bytes: u64,
    /// Items every mailbox together holds.
    pub total_items: u64,
    /// Encoded bytes every mailbox together holds.
    pub total_bytes: u64,
}

/// The limits `config` states, or why the server must not start.
pub fn resolve(config: Option<&MailboxConfig>) -> Result<MailboxLimits, NetworkError> {
    let c = config.ok_or_else(|| {
        NetworkError::msg(
            "[mailbox] must be set in kernel.toml: max_ttl_ms, max_key_bytes, max_take, \
             device_items, device_bytes, total_items and total_bytes",
        )
    })?;
    let fields = [
        ("max_ttl_ms", c.max_ttl_ms),
        ("max_key_bytes", c.max_key_bytes),
        ("max_take", u64::from(c.max_take)),
        ("device_items", c.device_items),
        ("device_bytes", c.device_bytes),
        ("total_items", c.total_items),
        ("total_bytes", c.total_bytes),
    ];
    if let Some((name, _)) = fields.iter().find(|(_, v)| *v == 0) {
        return Err(NetworkError::msg(format!(
            "[mailbox] {name} is 0: a mailbox that holds nothing would refuse every deposit"
        )));
    }
    Ok(MailboxLimits {
        max_ttl_ms: c.max_ttl_ms,
        max_key_bytes: c.max_key_bytes,
        max_take: c.max_take,
        quota: Quota {
            device_items: c.device_items,
            device_bytes: c.device_bytes,
            total_items: c.total_items,
            total_bytes: c.total_bytes,
        },
    })
}
