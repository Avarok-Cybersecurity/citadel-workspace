//! Whether the peer of a call reports what arrives there. No clock is here.

use std::time::Duration;
use web_time::Instant;

/// A peer that reports is heard from within this long.
pub const REPORTS_WITHIN: Duration = Duration::from_secs(1);
/// One that never did would have by now, a round trip aside.
const FIRST_WORD: Duration = Duration::from_millis(250);
/// One that did report and is silent for this long hears nothing, or cannot say so.
const SILENT: Duration = Duration::from_millis(400);
/// The line is given less until its queue is gone, which takes no longer than this. A wait that is
/// still there is the line's own: the route changed. A peer still silent will not report.
pub const QUEUE_GONE: Duration = Duration::from_secs(3);

#[derive(Default)]
pub struct Telling {
    /// When the last report was read.
    told_at: Option<Instant>,
    /// Since when something was sent and no report has come.
    untold_since: Option<Instant>,
    /// As the transport tells it, if it does.
    pub round_trip: Duration,
}

impl Telling {
    pub fn sent(&mut self, now: Instant) {
        self.untold_since.get_or_insert(now);
    }

    /// A report was read; when the one before it was.
    pub fn reported(&mut self, now: Instant) -> Option<Instant> {
        self.untold_since = None;
        self.told_at.replace(now)
    }

    /// Another line carries what is sent from here on, and the silence was the last one's.
    pub fn new_line(&mut self) {
        self.untold_since = None;
    }

    pub fn ever_did(&self) -> bool {
        self.told_at.is_some()
    }

    /// It did report, and nothing has come of what was sent for so long that the line was not full
    /// but gone.
    pub fn lost_the_line(&self, now: Instant) -> bool {
        self.told_at.is_some() && self.silent_for(now) >= REPORTS_WITHIN
    }

    fn silent_for(&self, now: Instant) -> Duration {
        self.untold_since
            .map_or(Duration::ZERO, |since| now.duration_since(since))
    }

    /// Also until a new peer had the time to say something.
    pub fn reports(&self, now: Instant) -> bool {
        let within = match self.told_at {
            // It is held to its word until it is plain that it will say no more.
            Some(_) => QUEUE_GONE,
            None => REPORTS_WITHIN.min(FIRST_WORD + self.round_trip),
        };
        self.silent_for(now) < within
    }

    /// It did report, and is silent while there is something to report.
    pub fn fell_silent(&self, now: Instant) -> bool {
        self.told_at.is_some() && (SILENT..QUEUE_GONE).contains(&self.silent_for(now))
    }
}
