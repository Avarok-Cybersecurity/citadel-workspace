//! A rate that may be used in bursts: what is sent is paid for by the time that passes. No clock is
//! here.

use std::time::Duration;
use web_time::Instant;

const MOST_OWED: Duration = Duration::from_millis(250);

pub struct Budget {
    bits_per_second: u32,
    /// How much of the rate may be saved up for a burst.
    saved: Duration,
    /// Below zero after a datagram that cost more than was there: the next one waits longer.
    bits: f64,
    /// `bits` is what there was then.
    at: Option<Instant>,
}

impl Budget {
    pub fn new(bits_per_second: u32, saved: Duration) -> Self {
        Self {
            bits_per_second,
            saved,
            bits: f64::from(bits_per_second) * saved.as_secs_f64(),
            at: None,
        }
    }

    pub fn set_rate(&mut self, bits_per_second: u32) {
        self.bits_per_second = bits_per_second;
    }

    /// When the next datagram may go: `now`, or a later time.
    pub fn due(&mut self, now: Instant) -> Instant {
        let passed = self.at.map_or(Duration::ZERO, |at| now.duration_since(at));
        self.at = Some(now);
        self.bits = (self.bits + passed.as_secs_f64() * f64::from(self.bits_per_second))
            .min(f64::from(self.bits_per_second) * self.saved.as_secs_f64());
        if self.bits > 0.0 {
            return now;
        }
        // A millisecond more, so that it is above zero by then.
        let missing = -self.bits / f64::from(self.bits_per_second);
        now + Duration::from_secs_f64(missing) + Duration::from_millis(1)
    }

    /// What was sent whether or not there was enough for it is owed, but for no longer than
    /// [`MOST_OWED`].
    pub fn spend(&mut self, bytes: usize) {
        let most = f64::from(self.bits_per_second) * MOST_OWED.as_secs_f64();
        self.bits = (self.bits - bytes as f64 * 8.0).max(-most);
    }
}

#[cfg(test)]
#[path = "budget_tests.rs"]
mod tests;
