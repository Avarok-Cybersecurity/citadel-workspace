//! What a call may send a peer that reports nothing: whatever the transport takes, until this end's
//! own queue is plain to see. No I/O and no clock are here.
//!
//! The round trip counts the way back too, which the peer may have filled, and a way that is long by
//! nature. So it takes two things at once, for a while: a round trip far above its own shortest of
//! late, and a picture that waits here because the transport takes no more.

use super::shortest::Shortest;
use std::time::Duration;
use web_time::Instant;

/// Sound, and hardly a picture.
const LEAST: f64 = 200_000.0;
/// Past this a limit limits nothing a call sends.
const MOST: f64 = 6_000_000.0;
/// A round trip this much above its shortest is a queue somewhere.
const LONG: i64 = 120_000;
/// A picture that has waited this long for the transport is behind.
pub const BEHIND: Duration = Duration::from_millis(80);
/// It was behind if it was within this long.
const LATELY: Duration = Duration::from_millis(400);
/// Both at once for this long are a queue of this end's making.
const FOR_A_WHILE: Duration = Duration::from_millis(300);
/// What a cut leaves of what was being sent, and how long it has to show.
const CUT: f64 = 0.7;
const CUT_EVERY: Duration = Duration::from_secs(1);
/// Growth a second, up to near where the queue was: past that the sound is late again.
const BACK: f64 = 1.5;
const NEAR: f64 = 0.8;
/// How long it stays there before more is tried, and the most it does when that keeps failing.
const HOLD: Duration = Duration::from_secs(60);
const MOST_HOLD: Duration = Duration::from_secs(240);

const LOOK_EVERY: Duration = Duration::from_millis(100);
const COUNTED_OVER: Duration = Duration::from_millis(500);

#[derive(Default)]
pub struct Untold {
    limit: Option<f64>,
    /// The last cut, and what was being sent then.
    cut: Option<(Instant, f64)>,
    /// How long that cut holds; `None` before there was one.
    hold: Option<Duration>,
    trips: Shortest,
    looked_at: Option<Instant>,
    behind_at: Option<Instant>,
    /// Since when there has been a queue of this end's.
    since: Option<Instant>,
    counting: Option<(Instant, f64)>,
    /// In bits a second.
    sending: f64,
}

impl Untold {
    pub fn limit(&self) -> Option<f64> {
        self.limit
    }

    /// What was sent of late, in bits a second.
    pub fn sending(&self) -> f64 {
        self.sending
    }

    /// It begins where the reports left off.
    pub fn begin(&mut self, limit: f64) {
        self.limit = Some(limit);
    }

    pub fn new_line(&mut self) {
        self.trips = Shortest::default();
        (self.since, self.behind_at) = (None, None);
    }

    pub fn sent(&mut self, now: Instant, bytes: usize) {
        let (from, bits) = self.counting.get_or_insert((now, 0.0));
        *bits += bytes as f64 * 8.0;
        let passed = now.duration_since(*from);
        if passed >= COUNTED_OVER {
            self.sending = *bits / passed.as_secs_f64();
            self.counting = Some((now, 0.0));
        }
    }

    /// The picture has waited [`BEHIND`] for the transport.
    pub fn behind(&mut self, now: Instant) {
        self.behind_at = Some(now);
    }

    /// This end was sending more than went on its way.
    pub fn was_behind(&self, now: Instant) -> bool {
        self.behind_at
            .is_some_and(|at| now.duration_since(at) < LATELY)
    }

    /// `round_trip` is what the transport tells, if it does.
    pub fn look(&mut self, now: Instant, round_trip: Option<Duration>) {
        let passed = match self.looked_at {
            Some(at) if now.duration_since(at) < LOOK_EVERY => return,
            Some(at) => now.duration_since(at),
            None => Duration::ZERO,
        };
        self.looked_at = Some(now);
        let longer = round_trip.map_or(0, |time| self.trips.wait(now, time.as_micros() as i64));
        if longer <= LONG || !self.was_behind(now) {
            self.since = None;
            return self.grow(now, passed.min(CUT_EVERY));
        }
        let lasted = now.duration_since(*self.since.get_or_insert(now)) >= FOR_A_WHILE;
        let cut_lately = self
            .cut
            .is_some_and(|(at, _)| now.duration_since(at) < CUT_EVERY);
        if lasted && !cut_lately {
            let sent = self
                .limit
                .map_or(self.sending, |limit| limit.min(self.sending));
            self.hold = Some(match (self.cut, self.hold) {
                // The same queue as before.
                (Some((at, _)), Some(hold)) if now.duration_since(at) < hold => hold,
                (_, Some(hold)) => (hold * 2).min(MOST_HOLD),
                (_, None) => HOLD,
            });
            self.cut = Some((now, sent));
            self.limit = Some((sent * CUT).max(LEAST));
        }
    }

    fn grow(&mut self, now: Instant, passed: Duration) {
        let Some(limit) = self.limit else {
            return;
        };
        let grown = limit * BACK.powf(passed.as_secs_f64());
        let held = self
            .cut
            .zip(self.hold)
            .filter(|((at, _), hold)| now.duration_since(*at) < *hold);
        self.limit = match held {
            Some(((_, sent), _)) => Some(grown.min(sent * NEAR).max(limit)),
            None => Some(grown).filter(|grown| *grown < MOST),
        };
        if self.limit.is_none() {
            (self.cut, self.hold) = (None, None);
        }
    }
}

#[cfg(test)]
#[path = "untold_tests.rs"]
mod tests;
