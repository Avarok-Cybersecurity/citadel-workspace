//! How much a call may send to one peer, sound and picture together. Sound is never held back by
//! it: the picture gets what sound leaves.
//!
//! While the peer reports what arrives (`ArrivalReport`), the rate follows how long the line holds
//! what it is given: it falls at once when that grows, and rises slowly while it does not. A report
//! can lower the rate; it raises it only as far as what this end has been sending allows. A peer
//! that reports nothing is sent what the transport takes ([`Untold`]). No I/O and no clock are here.

use super::sent_log::Told;
use super::shortest::Shortest;
use super::telling::{Telling, QUEUE_GONE, REPORTS_WITHIN};
use super::untold::Untold;
use citadel_sdk::prelude::DatagramLane;
use std::time::Duration;
use web_time::Instant;

/// What a call begins with, in bits a second. A line that takes more is found out in the first
/// second, and one that takes less has little to get rid of by then.
const FIRST: f64 = 400_000.0;
/// Room for a call's sound and little picture.
const LEAST: f64 = 160_000.0;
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
const OPENING_GROWTH: f64 = 2.0;
const GROWTH: f64 = 1.08;
/// How far past what is being sent the rate may go: by a share of it, and by enough for the next
/// size of picture when little is sent.
const AHEAD: f64 = 1.75;
const AHEAD_AT_LEAST: f64 = 200_000.0;

/// A transport that takes nothing for less than this is busy with a burst.
const STALLED: Duration = Duration::from_millis(100);

pub struct PictureRate {
    bits_per_second: f64,
    /// The line has not been full yet.
    opening: bool,
    cut_at: Option<Instant>,
    peer: Telling,
    took: Shortest,
    /// The wait the last report told of: one late fragment is not a queue, two are.
    last_wait: i64,
    /// Since when every report has told of a long one.
    long_since: Option<Instant>,
    untold: Untold,
    /// The peer reported when it was last looked at.
    reported: bool,
    /// Since when the transport has not taken even what is paced.
    taken_none_since: Option<Instant>,
    /// There was a queue on the line when the last report was made.
    full: bool,
    /// The rate is as far past what is sent as it may go: more is not needed.
    ample: bool,
    /// Some of the picture was left out.
    left_out: bool,
    /// The rate when the peer last told of its line, and whether that had not been full yet.
    last_told: Option<(f64, bool)>,
    /// The same from before the peer fell silent, and when it was heard again.
    before_silence: Option<(Instant, (f64, bool))>,
}

impl Default for PictureRate {
    fn default() -> Self {
        Self {
            bits_per_second: FIRST,
            opening: true,
            cut_at: None,
            peer: Telling::default(),
            took: Shortest::default(),
            last_wait: 0,
            long_since: None,
            untold: Untold::default(),
            reported: false,
            taken_none_since: None,
            full: false,
            ample: false,
            left_out: false,
            last_told: None,
            before_silence: None,
        }
    }
}

impl PictureRate {
    /// `bytes` left, with what carries them.
    pub fn sent(&mut self, now: Instant, bytes: usize) {
        self.peer.sent(now);
        self.untold.sent(now, bytes);
    }

    /// The lane for the picture: paced while the peer's reports set its rate. Without them it
    /// waits for the transport to have room.
    pub fn lane(&self, now: Instant) -> DatagramLane {
        match self.peer.reports(now) {
            true => DatagramLane::Paced,
            false => DatagramLane::Waits,
        }
    }

    /// What may be sent, in bits a second; `None` when the transport's room is all there is to go by.
    pub fn limit(&self, now: Instant) -> Option<u32> {
        match self.peer.reports(now) {
            true => Some(self.bits_per_second as u32),
            false => self.untold.limit().map(|limit| limit as u32),
        }
    }

    /// The limit once the line has been full. Until then it is a guess that only grows, and worth
    /// saying only when a picture made smaller for it may grow again.
    pub fn found(&self, now: Instant) -> Option<u32> {
        if !self.peer.reports(now) {
            // While nothing says how much is too much, a smaller picture may try the next size.
            let tries = self.left_out && !self.untold.was_behind(now);
            return self.limit(now).or(tries.then_some(MOST as u32));
        }
        let known = !self.opening || (self.left_out && self.ample);
        self.limit(now).filter(|_| known)
    }

    /// Some of the picture waited too long for its turn and was dropped.
    pub fn left_out(&mut self) {
        self.left_out = true;
    }

    pub fn told(&mut self, now: Instant, told: Told) {
        if !self.peer.reports(now) && !self.untold.was_behind(now) {
            // Its first word comes late: what went well until now goes on.
            self.bits_per_second = self.bits_per_second.max(self.untold.sending().min(MOST));
        }
        let since = self.peer.reported(now);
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
        self.last_told = Some((self.bits_per_second, self.opening));
    }

    /// The peer is heard again after a silence that most of what was sent did not survive: the line
    /// was not full but gone. A full one is silent as long, and brings later what it was given.
    pub fn lost_the_line(&mut self, now: Instant, told: &Told) -> bool {
        if self.peer.was_silent(now) {
            self.before_silence = self.line_before(now).map(|line| (now, line));
        }
        let heard_again = self.before_silence.map(|(at, _)| now.duration_since(at));
        told.lost_most && heard_again.is_some_and(|since| since < REPORTS_WITHIN / 2)
    }

    /// Another line carries the call, which begins with what the last one took while the peer still
    /// told of it: what became of it after that is how a line ends. The path says that it changed
    /// up to a second after the peer is heard over it, and those first reports count what was lost
    /// with the last one.
    pub fn another_line(&mut self, now: Instant) {
        let before = self.line_before(now);
        self.new_line();
        self.peer.new_line();
        (self.full, self.taken_none_since) = (false, None);
        self.before_silence = None;
        if let Some((took, opening)) = before {
            self.bits_per_second = self.bits_per_second.max(took);
            self.opening = opening;
        }
    }

    /// What was last told before the silence that has just ended, or that lasts.
    fn line_before(&self, now: Instant) -> Option<(f64, bool)> {
        self.before_silence
            .filter(|(heard_again, _)| now.duration_since(*heard_again) < QUEUE_GONE)
            .map(|(_, line)| line)
            .or(self.last_told)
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
    fn new_line(&mut self) {
        self.took = Shortest::default();
        self.untold.new_line();
        (self.last_wait, self.long_since) = (0, None);
    }

    fn grow(&mut self, by: f64, sending: Option<f64>) {
        let most = sending.map_or(self.bits_per_second, |sending| {
            sending * AHEAD + AHEAD_AT_LEAST
        });
        self.ample = self.bits_per_second * by >= most;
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
        self.peer.fell_silent(now) || (self.full && self.peer.reports(now))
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

    /// The picture has waited long for the transport to take it.
    pub fn behind(&mut self, now: Instant) {
        self.untold.behind(now);
    }

    /// The transport's round trip, where it tells one: all there is to go by for a peer that
    /// reports nothing.
    pub fn look(&mut self, now: Instant, round_trip: Option<Duration>) {
        self.peer.round_trip = round_trip.unwrap_or_default();
        if self.peer.reports(now) {
            self.reported = self.peer.ever_did();
            return;
        }
        if std::mem::take(&mut self.reported) {
            self.untold.begin(self.bits_per_second);
        }
        self.untold.look(now, round_trip);
    }
}

#[cfg(test)]
#[path = "picture_rate_tests.rs"]
mod tests;
