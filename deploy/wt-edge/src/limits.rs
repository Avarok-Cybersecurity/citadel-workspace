//! The edge's caps as pure state: session admission (total and per client address) and a byte
//! bucket per session direction. No I/O and no clock of their own: callers pass `now`.

use std::collections::HashMap;
use std::net::IpAddr;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::refusal::Refusal;

/// Who holds a session slot. Cloned into each session; the slot is the `Ticket`.
#[derive(Clone)]
pub struct Admission {
    inner: Arc<Mutex<Held>>,
}

struct Held {
    max_total: usize,
    max_per_ip: usize,
    total: usize,
    per_ip: HashMap<IpAddr, usize>,
}

/// One admitted session's slot, given back when dropped.
pub struct Ticket {
    inner: Arc<Mutex<Held>>,
    ip: IpAddr,
}

impl Admission {
    pub fn new(max_total: usize, max_per_ip: usize) -> Self {
        Self {
            inner: Arc::new(Mutex::new(Held {
                max_total,
                max_per_ip,
                total: 0,
                per_ip: HashMap::new(),
            })),
        }
    }

    pub fn try_admit(&self, ip: IpAddr) -> Result<Ticket, Refusal> {
        let mut held = lock(&self.inner);
        if held.total >= held.max_total {
            return Err(Refusal::AtCapacity);
        }
        let max_per_ip = held.max_per_ip;
        let from_ip = held.per_ip.entry(ip).or_insert(0);
        if *from_ip >= max_per_ip {
            return Err(Refusal::PerIpCap);
        }
        *from_ip += 1;
        held.total += 1;
        Ok(Ticket {
            inner: self.inner.clone(),
            ip,
        })
    }

    pub fn active(&self) -> usize {
        lock(&self.inner).total
    }
}

impl Drop for Ticket {
    fn drop(&mut self) {
        let mut held = lock(&self.inner);
        held.total -= 1;
        if let Some(n) = held.per_ip.get_mut(&self.ip) {
            *n -= 1;
            if *n == 0 {
                held.per_ip.remove(&self.ip);
            }
        }
    }
}

/// A poisoned lock means a panic mid-update: the counts can no longer be trusted, so the edge
/// stops rather than relay under wrong caps.
fn lock(inner: &Mutex<Held>) -> std::sync::MutexGuard<'_, Held> {
    inner.lock().expect("admission state poisoned by a panic")
}

/// A token bucket of bytes: `rate` per second, holding at most `burst`.
pub struct ByteBucket {
    rate: u64,
    burst: u64,
    tokens: f64,
    last: Instant,
}

impl ByteBucket {
    pub fn new(rate: u64, burst: u64, now: Instant) -> Self {
        Self {
            rate,
            burst,
            tokens: burst as f64,
            last: now,
        }
    }

    fn refill(&mut self, now: Instant) {
        let elapsed = now.saturating_duration_since(self.last).as_secs_f64();
        self.last = now;
        self.tokens = (self.tokens + elapsed * self.rate as f64).min(self.burst as f64);
    }

    /// Takes `n` bytes; returns how long the caller must wait before sending them.
    pub fn take(&mut self, n: u64, now: Instant) -> Duration {
        self.refill(now);
        self.tokens -= n as f64;
        if self.tokens >= 0.0 {
            Duration::ZERO
        } else {
            Duration::from_secs_f64(-self.tokens / self.rate as f64)
        }
    }

    /// Takes `n` bytes if they are there now, and nothing otherwise: for what is dropped rather
    /// than delayed (a relayed datagram).
    pub fn try_take(&mut self, n: u64, now: Instant) -> bool {
        self.refill(now);
        let there = self.tokens >= n as f64;
        if there {
            self.tokens -= n as f64;
        }
        there
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: IpAddr = IpAddr::V4(std::net::Ipv4Addr::new(192, 0, 2, 1));
    const B: IpAddr = IpAddr::V4(std::net::Ipv4Addr::new(192, 0, 2, 2));

    #[test]
    fn the_total_cap_refuses_one_more_until_one_ends() {
        let admission = Admission::new(2, 2);
        let first = admission.try_admit(A).unwrap();
        let _second = admission.try_admit(B).unwrap();
        assert_eq!(admission.try_admit(B).err(), Some(Refusal::AtCapacity));
        drop(first);
        assert!(admission.try_admit(B).is_ok());
    }

    #[test]
    fn one_address_cannot_take_every_slot() {
        let admission = Admission::new(10, 2);
        let _a1 = admission.try_admit(A).unwrap();
        let a2 = admission.try_admit(A).unwrap();
        assert_eq!(admission.try_admit(A).err(), Some(Refusal::PerIpCap));
        assert!(admission.try_admit(B).is_ok());
        drop(a2);
        assert!(admission.try_admit(A).is_ok());
    }

    #[test]
    fn slots_are_given_back_exactly() {
        let admission = Admission::new(3, 3);
        let tickets: Vec<_> = (0..3).map(|_| admission.try_admit(A).unwrap()).collect();
        assert_eq!(admission.active(), 3);
        drop(tickets);
        assert_eq!(admission.active(), 0);
    }

    #[test]
    fn the_bucket_allows_its_burst_then_paces_at_its_rate() {
        let t0 = Instant::now();
        let mut bucket = ByteBucket::new(1000, 500, t0);
        assert_eq!(bucket.take(500, t0), Duration::ZERO);
        assert_eq!(bucket.take(1000, t0), Duration::from_secs(1));
        // Ten seconds later the debt is repaid and the bucket refilled, but only to its burst.
        let later = t0 + Duration::from_secs(10);
        assert_eq!(bucket.take(500, later), Duration::ZERO);
        assert!(bucket.take(1, later) > Duration::ZERO);
    }

    #[test]
    fn a_refused_try_take_costs_nothing_and_the_rate_refills_it() {
        let t0 = Instant::now();
        let mut bucket = ByteBucket::new(1000, 1000, t0);
        assert!(bucket.try_take(600, t0));
        assert!(!bucket.try_take(600, t0), "only 400 left");
        assert!(bucket.try_take(400, t0), "the refusal took none");
        assert!(!bucket.try_take(1, t0));
        assert!(bucket.try_take(500, t0 + Duration::from_millis(500)));
    }
}
