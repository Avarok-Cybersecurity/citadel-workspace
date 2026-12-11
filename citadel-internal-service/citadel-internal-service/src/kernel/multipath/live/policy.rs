//! What the shipped agent's messengers run with (`CitadelWorkspaceService::with_messenger`).

use super::MessengerConfig;
use citadel_multipath::messenger::Limits;
use citadel_multipath::outbox::RetryPolicy;
use std::time::Duration;

/// A copy is tried again after 2 s, doubling to at most 5 min, so a device back from a long
/// sleep is reached within minutes and a dead one costs one attempt every 5 min. The outbox holds
/// 4,096 copies and 64 MiB of message bytes, the inbox 4,096 envelopes behind gaps; a group send
/// seals for at most 256 devices; a take asks for 64 items; a commit retries a conflicting
/// account write 8 times. Ticks every second, which bounds how late a due retry goes out.
pub const AGENT_MESSENGER: MessengerConfig = MessengerConfig {
    limits: Limits {
        retry: RetryPolicy {
            first_ms: 2_000,
            max_ms: 300_000,
        },
        outbox_cap: 4_096,
        max_recipients: 256,
        outbox_bytes_cap: 64 << 20,
        inbox_cap: 4_096,
        take_batch: 64,
        commit_attempts: 8,
    },
    tick: Duration::from_secs(1),
};
