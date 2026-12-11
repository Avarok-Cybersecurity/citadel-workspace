//! The test server's mailbox clock: the system's time, or a time frozen when the clock was made,
//! plus however far a test moved it on, so a TTL check need not wait out the TTL.

use citadel_internal_service::kernel::multipath::SystemClock;
use citadel_multipath::messenger::Clock;
use citadel_multipath::Instant;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

#[derive(Clone)]
pub struct TestClock {
    frozen_at: Option<Instant>,
    moved_on_ms: Arc<AtomicU64>,
}

impl TestClock {
    /// The system's time, as the server's mailbox uses.
    pub fn system() -> Self {
        Self {
            frozen_at: None,
            moved_on_ms: Arc::default(),
        }
    }

    /// Stands still, as the conformance suites expect, until `advance` moves it.
    pub fn frozen() -> Self {
        Self {
            frozen_at: Some(SystemClock.now()),
            moved_on_ms: Arc::default(),
        }
    }

    pub fn advance(&self, ms: u64) {
        self.moved_on_ms.fetch_add(ms, Ordering::SeqCst);
    }
}

impl Clock for TestClock {
    fn now(&self) -> Instant {
        let base = self.frozen_at.unwrap_or_else(|| SystemClock.now());
        base.plus(self.moved_on_ms.load(Ordering::SeqCst))
    }
}
