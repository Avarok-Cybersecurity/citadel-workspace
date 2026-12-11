//! A server that answers an operation `RateLimited` is asked again, later: the refusal means
//! the session's request budget is spent for now (the workspace server's per-CID token bucket),
//! not that the operation is wrong. How much later, and how often, is the caller's to state.

use std::future::Future;
use std::time::Duration;

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct RateLimitBackoff {
    /// The wait before the first retry; each later one doubles it.
    pub first_ms: u64,
    pub max_ms: u64,
    /// Every try, the first included: past this the refusal is the caller's.
    pub attempts: u32,
}

impl RateLimitBackoff {
    /// The wait before retry `n` (0 is the first retry).
    pub fn delay_ms(&self, n: u32) -> u64 {
        self.first_ms
            .saturating_mul(1u64 << n.min(63))
            .min(self.max_ms)
    }
}

/// Waits between tries.
pub trait Sleeper {
    fn sleep_ms(&self, ms: u64) -> impl Future<Output = ()> + Send;
}

/// The runtime's timer, native or in the browser.
#[derive(Copy, Clone, Debug)]
pub struct IoSleeper;

impl Sleeper for IoSleeper {
    fn sleep_ms(&self, ms: u64) -> impl Future<Output = ()> + Send {
        citadel_io::time::sleep(Duration::from_millis(ms))
    }
}
