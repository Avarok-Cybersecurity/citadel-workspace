//! How long something takes past the least it took of late. No clock is here.

use std::collections::VecDeque;
use std::time::Duration;
use web_time::Instant;

/// How long the shortest time seen is believed: a route can change.
const BASE_LIFE: Duration = Duration::from_secs(20);

/// The shortest time of late.
#[derive(Default)]
pub struct Shortest(VecDeque<(Instant, i64)>);

impl Shortest {
    /// How much longer than the shortest `micros` is.
    pub fn wait(&mut self, now: Instant, micros: i64) -> i64 {
        while self.0.back().is_some_and(|(_, other)| *other >= micros) {
            self.0.pop_back();
        }
        self.0.push_back((now, micros));
        while self
            .0
            .front()
            .is_some_and(|(at, _)| now.duration_since(*at) > BASE_LIFE)
        {
            self.0.pop_front();
        }
        self.0
            .front()
            .map_or(0, |(_, shortest)| micros.saturating_sub(*shortest))
    }
}
