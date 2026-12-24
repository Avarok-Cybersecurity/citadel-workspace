//! The `[wake]` policy in-crate tests run with. The shipped kernel.toml's link lifetime (a day,
//! W4); limits small enough that a test reaches them in a few sends.

use super::config::{WakeLimits, WakeLinkPolicy, WakePolicy};

pub(crate) const DAY_MS: u64 = 86_400_000;

pub(crate) const TEST_POLICY: WakePolicy = WakePolicy {
    link: WakeLinkPolicy {
        link_ttl_ms: DAY_MS,
    },
    limits: WakeLimits {
        per_pair_burst: 2,
        per_pair_refill_ms: 60_000,
        per_sender_per_hour: 5,
    },
};
