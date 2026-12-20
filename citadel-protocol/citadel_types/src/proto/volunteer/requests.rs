//! A per-requester limit on tunnel requests (VOLUNTEER-RELAY.md §1.4): at most
//! `requests_per_minute` from any one requester in a sliding minute, so tunnel requests cannot
//! be used to sweep a volunteer's contacts.

use std::collections::{HashMap, VecDeque};
use std::time::Duration;

const WINDOW: Duration = Duration::from_secs(60);

/// The recent requests of each requester.
#[derive(Clone, Debug, Default)]
pub struct RequestLimiter {
    seen: HashMap<u64, VecDeque<Duration>>,
}

impl RequestLimiter {
    /// Whether `requester` may make another request at `now`, with `per_minute` allowed. Counts
    /// the request when it may; a refused request is not counted, so waiting always recovers.
    pub fn allow(&mut self, requester: u64, per_minute: u16, now: Duration) -> bool {
        let times = self.seen.entry(requester).or_default();
        while times
            .front()
            .is_some_and(|t| now.saturating_sub(*t) >= WINDOW)
        {
            times.pop_front();
        }
        match times.len() < per_minute as usize {
            true => {
                times.push_back(now);
                true
            }
            false => false,
        }
    }

    /// Forgets requesters with nothing in the window, so the map stays bounded by recent ones.
    pub fn prune(&mut self, now: Duration) {
        self.seen.retain(|_, times| {
            times
                .back()
                .is_some_and(|t| now.saturating_sub(*t) < WINDOW)
        });
    }
}
