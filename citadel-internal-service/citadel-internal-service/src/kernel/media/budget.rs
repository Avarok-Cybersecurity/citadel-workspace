//! A rate that may be used in bursts: what is sent is paid for by the time that passes. No clock is
//! here.

use std::time::Duration;
use web_time::Instant;

/// How much of the rate may be saved up for a burst.
const SAVED: Duration = Duration::from_millis(200);

pub struct Budget {
    bits_per_second: u32,
    /// Below zero after a datagram that cost more than was there: the next one waits longer.
    bits: f64,
    /// `bits` is what there was then.
    at: Option<Instant>,
}

impl Budget {
    pub fn new(bits_per_second: u32) -> Self {
        Self {
            bits_per_second,
            bits: Self::most(bits_per_second),
            at: None,
        }
    }

    fn most(bits_per_second: u32) -> f64 {
        f64::from(bits_per_second) * SAVED.as_secs_f64()
    }

    /// When the next datagram may go: `now`, or a later time.
    pub fn due(&mut self, now: Instant) -> Instant {
        let passed = self.at.map_or(Duration::ZERO, |at| now.duration_since(at));
        self.at = Some(now);
        self.bits = (self.bits + passed.as_secs_f64() * f64::from(self.bits_per_second))
            .min(Self::most(self.bits_per_second));
        if self.bits > 0.0 {
            return now;
        }
        // A millisecond more, so that it is above zero by then.
        let missing = -self.bits / f64::from(self.bits_per_second);
        now + Duration::from_secs_f64(missing) + Duration::from_millis(1)
    }

    pub fn spend(&mut self, bytes: usize) {
        self.bits -= bytes as f64 * 8.0;
    }
}

#[cfg(test)]
#[path = "budget_tests.rs"]
mod tests;
