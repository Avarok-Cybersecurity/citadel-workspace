//! What is heard of the peer over the route under a call. A call's sound arrives many times a
//! second, so a route that takes half a second to say anything is worth a look long before its
//! next probe would be due.
//!
//! Decision only: the caller passes in how many datagrams have arrived so far, and the time.

use std::time::Duration;

/// Datagrams without a gap that make a call of it, rather than a stray one.
const A_CALL: u64 = 10;
/// A gap no steady sound leaves. Sound that pauses while nobody speaks leaves some this long; they
/// cost one probe.
const HUSH: Duration = Duration::from_millis(400);
/// How long after the last datagram the route is still taken to have a call on it.
const CALL_LINGERS: Duration = Duration::from_secs(10);
/// How often a route under a call is probed: this end may hear its peer well and not be heard.
const IN_CALL_PROBES: Duration = Duration::from_secs(1);
/// How often the caller looks at a route under a call.
const IN_CALL_TICK: Duration = Duration::from_millis(100);

#[derive(Default)]
pub(crate) struct Hearing {
    arrivals: u64,
    /// Arrived since the last gap.
    flow: u64,
    last: Option<Duration>,
}

impl Hearing {
    /// `arrivals` datagrams have come over the connection by `now`.
    pub(crate) fn heard(&mut self, arrivals: u64, now: Duration) {
        let new = arrivals.saturating_sub(self.arrivals);
        self.arrivals = arrivals;
        if new == 0 {
            return;
        }
        if self.gap(now).is_none_or(|gap| gap >= HUSH) {
            self.flow = 0;
        }
        self.flow += new;
        self.last = Some(now);
    }

    fn gap(&self, now: Duration) -> Option<Duration> {
        Some(now.saturating_sub(self.last?))
    }

    fn in_call(&self, now: Duration) -> bool {
        self.flow >= A_CALL && self.gap(now).is_some_and(|gap| gap < CALL_LINGERS)
    }

    /// A call was heard on the route and is not now.
    pub(crate) fn hushed(&self, now: Duration) -> bool {
        self.in_call(now) && self.gap(now).is_some_and(|gap| gap >= HUSH)
    }

    /// How often to probe a route that is probed each `interval` while nothing is on it.
    pub(crate) fn probe_every(&self, now: Duration, interval: Duration) -> Duration {
        match self.in_call(now) {
            true => interval.min(IN_CALL_PROBES),
            false => interval,
        }
    }

    /// How long to the next look at a route looked at each `tick` while nothing is on it.
    pub(crate) fn look_every(&self, now: Duration, tick: Duration) -> Duration {
        match self.in_call(now) {
            true => tick.min(IN_CALL_TICK),
            false => tick,
        }
    }
}

/// How long the answer to a probe is waited for once there is a reason to doubt the path it went
/// over, given the path's round trip `rtt`; unknown, it is taken to be slow.
pub(crate) fn doubted_answer_within(rtt: Option<Duration>) -> Duration {
    const LEAST: Duration = Duration::from_millis(400);
    const MOST: Duration = Duration::from_secs(2);
    const UNKNOWN: Duration = Duration::from_secs(1);
    rtt.map_or(UNKNOWN, |rtt| (rtt * 4).clamp(LEAST, MOST))
}

#[cfg(test)]
#[path = "route_hearing_tests.rs"]
mod tests;
