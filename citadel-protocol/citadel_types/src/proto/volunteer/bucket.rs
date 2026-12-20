//! A token bucket over bytes, for a volunteer's forwarding caps (VOLUNTEER-RELAY.md §1.4). A
//! datagram that finds the bucket short is dropped, never queued, so the inner QUIC connection's
//! congestion control backs off. The clock is passed in.

use std::time::Duration;

/// Bytes a volunteer may still forward, refilled at a fixed rate up to one second's worth.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TokenBucket {
    bytes_per_sec: u64,
    tokens: u64,
    last: Duration,
}

impl TokenBucket {
    /// A full bucket for `kbps` kilobits a second (1 kbit = 1000 bits), as of `now`.
    pub fn new(kbps: u32, now: Duration) -> Self {
        let bytes_per_sec = kbps as u64 * 1000 / 8;
        Self {
            bytes_per_sec,
            tokens: bytes_per_sec,
            last: now,
        }
    }

    /// The bytes available at `now`, after refilling for the time since the last call. A clock
    /// that went backwards refills nothing.
    pub fn available(&mut self, now: Duration) -> u64 {
        let elapsed = now.saturating_sub(self.last);
        let refill = (elapsed.as_nanos() * self.bytes_per_sec as u128 / 1_000_000_000) as u64;
        if refill > 0 {
            self.tokens = (self.tokens + refill).min(self.bytes_per_sec);
            self.last = now;
        }
        self.tokens
    }

    /// Whether `len` bytes fit at `now`. Takes them when they do; takes nothing when they don't.
    pub fn take(&mut self, len: usize, now: Duration) -> bool {
        let len = len as u64;
        match self.available(now) >= len {
            true => {
                self.tokens -= len;
                true
            }
            false => false,
        }
    }
}
