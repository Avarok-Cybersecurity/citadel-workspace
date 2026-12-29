//! How much a call may send to one peer, sound and picture together. Sound is never held back by
//! it: the picture gets what sound leaves.
//!
//! While the peer reports what arrives (`ArrivalReport`), the rate follows how long the line holds
//! what it is given: it falls at once when that grows, and rises slowly while it does not. A report
//! can lower the rate; it raises it only as far as what this end has been sending allows. A peer
//! that reports nothing leaves the round trip to go by, which also counts the way back. No I/O and
//! no clock are here.

use super::sent_log::Told;
use super::shortest::Shortest;
use citadel_sdk::prelude::DatagramLane;
use std::time::Duration;
use web_time::Instant;

/// What a call begins with, in bits a second. A line that takes more is found out in the first
/// second, and one that takes less has little to get rid of by then.
const FIRST: f64 = 400_000.0;
/// Room for a call's sound and little picture.
const LEAST: f64 = 160_000.0;
/// The same while the peer reports nothing: less is known, so less is taken away.
const LEAST_UNTOLD: f64 = 200_000.0;
/// More than a camera and a shared screen at their best.
const MOST: f64 = 6_000_000.0;

/// A wait on the line this long adds nothing a listener hears.
const SHORT_WAIT: i64 = 30_000;
/// A wait past this is one that is still growing.
const LONG_WAIT: i64 = 60_000;
/// Losing less than this is what some lines do, full or not.
const SOME_LOST: f64 = 0.02;
/// Losing more than this is what a full line does.
const MANY_LOST: f64 = 0.10;
/// A cut goes below what the line delivered, so that what waits on it leaves.
const CUT: f64 = 0.85;
/// Growth a second, until the line was first full and since.
const OPENING_GROWTH: f64 = 9.0;
const GROWTH: f64 = 1.08;
/// How far past what is being sent the rate may go: by a share of it, and by enough for the next
/// size of picture when little is sent.
const AHEAD: f64 = 1.5;
const AHEAD_AT_LEAST: f64 = 200_000.0;

/// A peer that reports is heard from within this long.
const REPORTS_WITHIN: Duration = Duration::from_secs(1);
/// How often the round trip is looked at, and what it says.
const ROUND_TRIP_EVERY: Duration = Duration::from_secs(2);
const SHORT_ROUND_TRIP_WAIT: i64 = 50_000;
const LONG_ROUND_TRIP_WAIT: i64 = 150_000;
const ROUND_TRIP_CUT: f64 = 0.6;
/// Each time it is looked at, until the line was first full and since.
const ROUND_TRIP_OPENING_GROWTH: f64 = 1.4;
const ROUND_TRIP_GROWTH: f64 = 1.1;

/// The line is given less until its queue is gone, which takes no longer than this. A wait that is
/// still there is the line's own: the route changed.
const QUEUE_GONE: Duration = Duration::from_secs(3);

/// A transport that takes nothing for less than this is busy with a burst.
const STALLED: Duration = Duration::from_millis(100);

pub struct PictureRate {
    bits_per_second: f64,
    /// The line has not been full yet.
    opening: bool,
    cut_at: Option<Instant>,
    /// When the last report was read.
    told_at: Option<Instant>,
    /// Since when something was sent and no report has come.
    untold_since: Option<Instant>,
    took: Shortest,
    /// The wait the last report told of: one late fragment is not a queue, two are.
    last_wait: i64,
    /// Since when every report has told of a long one.
    long_since: Option<Instant>,
    round_trips: Shortest,
    /// When the round trip was last looked at; `None` while the transport tells none.
    round_trip_at: Option<Instant>,
    /// Since when the transport has not taken even what is paced.
    taken_none_since: Option<Instant>,
    /// There was a queue on the line when the last report was made.
    full: bool,
}

impl Default for PictureRate {
    fn default() -> Self {
        Self {
            bits_per_second: FIRST,
            opening: true,
            cut_at: None,
            told_at: None,
            untold_since: None,
            took: Shortest::default(),
            last_wait: 0,
            long_since: None,
            round_trips: Shortest::default(),
            round_trip_at: None,
            taken_none_since: None,
            full: false,
        }
    }
}

impl PictureRate {
    pub fn sent(&mut self, now: Instant) {
        self.untold_since.get_or_insert(now);
    }

    fn is_told(&self, now: Instant) -> bool {
        self.untold_since
            .is_none_or(|since| now.duration_since(since) < REPORTS_WITHIN)
    }

    /// The lane for the picture: paced while the peer's reports set its rate. Without them it
    /// waits for the transport to have room.
    pub fn lane(&self, now: Instant) -> DatagramLane {
        match self.is_told(now) {
            true => DatagramLane::Paced,
            false => DatagramLane::Waits,
        }
    }

    /// What may be sent, in bits a second; `None` when the transport's room is all there is to go by.
    pub fn limit(&self, now: Instant) -> Option<u32> {
        let limited = self.is_told(now) || self.round_trip_at.is_some();
        limited.then_some(self.bits_per_second as u32)
    }

    /// The limit once the line has been full. Until then it is a guess that only grows.
    pub fn found(&self, now: Instant) -> Option<u32> {
        self.limit(now).filter(|_| !self.opening)
    }

    pub fn told(&mut self, now: Instant, told: Told) {
        let since = self.told_at.replace(now);
        self.untold_since = None;
        if told.anew {
            self.new_line();
        }
        let wait = self.waited(now, told.took_micros);
        self.full = wait > LONG_WAIT;
        let before_the_cut = self.cut_at.is_some_and(|at| told.sent_at <= at);
        if wait > LONG_WAIT || told.lost > MANY_LOST {
            if !before_the_cut {
                let delivered = told.bits_per_second.unwrap_or(self.bits_per_second);
                self.cut(now, self.bits_per_second.min(delivered) * CUT, LEAST);
            }
        } else if wait < SHORT_WAIT && told.lost < SOME_LOST {
            let passed = since.map_or(Duration::ZERO, |since| now.duration_since(since));
            let growth = if self.opening { OPENING_GROWTH } else { GROWTH };
            // At most as if a report had come every tenth of a second or so.
            let seconds = passed.min(REPORTS_WITHIN / 4).as_secs_f64();
            self.grow(growth.powf(seconds), told.sent_bits_per_second);
        }
    }

    fn waited(&mut self, now: Instant, took: i64) -> i64 {
        let this = self.took.wait(now, took);
        let wait = this.min(std::mem::replace(&mut self.last_wait, this));
        if wait <= LONG_WAIT {
            self.long_since = None;
        } else if now.duration_since(*self.long_since.get_or_insert(now)) > QUEUE_GONE {
            self.new_line();
            return 0;
        }
        wait
    }

    /// What was learnt of how long the line takes says nothing of it any more.
    pub fn new_line(&mut self) {
        self.took = Shortest::default();
        self.round_trips = Shortest::default();
        (self.last_wait, self.long_since) = (0, None);
    }

    fn grow(&mut self, by: f64, sending: Option<f64>) {
        let most = sending.map_or(self.bits_per_second, |sending| {
            sending * AHEAD + AHEAD_AT_LEAST
        });
        let grown = (self.bits_per_second * by).min(most).min(MOST);
        self.bits_per_second = self.bits_per_second.max(grown);
    }

    fn cut(&mut self, now: Instant, to: f64, least: f64) {
        self.bits_per_second = to.max(least);
        self.opening = false;
        self.cut_at = Some(now);
    }

    /// The picture is to wait until the queue on the line is gone: whatever else is sent makes the
    /// sound later.
    pub fn is_full(&self, now: Instant) -> bool {
        self.full && self.is_told(now)
    }

    /// The transport takes what is paced.
    pub fn takes(&mut self) {
        self.taken_none_since = None;
    }

    /// The transport takes not even what is paced: once that lasts, too much is on its way.
    pub fn stalled(&mut self, now: Instant) {
        let since = *self.taken_none_since.get_or_insert(now);
        let cut_lately = self
            .cut_at
            .is_some_and(|at| now.duration_since(at) < REPORTS_WITHIN / 2);
        if now.duration_since(since) >= STALLED && !cut_lately {
            self.cut(now, self.bits_per_second * CUT, LEAST);
        }
    }

    /// The transport's round trip, for a peer that reports nothing.
    pub fn round_trip(&mut self, now: Instant, round_trip: Duration) {
        if self
            .round_trip_at
            .is_some_and(|at| now.duration_since(at) < ROUND_TRIP_EVERY)
        {
            return;
        }
        self.round_trip_at = Some(now);
        let wait = self.round_trips.wait(now, round_trip.as_micros() as i64);
        if self.is_told(now) {
            return;
        }
        self.bits_per_second = self.bits_per_second.max(LEAST_UNTOLD);
        if wait > LONG_ROUND_TRIP_WAIT {
            self.cut(now, self.bits_per_second * ROUND_TRIP_CUT, LEAST_UNTOLD);
        } else if wait < SHORT_ROUND_TRIP_WAIT {
            let growth = match self.opening {
                true => ROUND_TRIP_OPENING_GROWTH,
                false => ROUND_TRIP_GROWTH,
            };
            self.bits_per_second = (self.bits_per_second * growth).min(MOST);
        }
    }
}

#[cfg(test)]
#[path = "picture_rate_tests.rs"]
mod tests;
