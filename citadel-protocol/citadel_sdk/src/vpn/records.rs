//! What an exit records (docs/plans/vpn/07-exit.md §7.7): the bytes it carried for each member,
//! one line per member per UTC day, handed to a port the host passes. [`Recording::to_log`] is
//! the one adapter every host uses, so every exit writes the same line. Nothing is kept on disk;
//! two days are kept in memory, the day that is being written and the day before it.

use citadel_vpn::{ExitRecords, MemberDay};
use std::time::Duration;

/// Today and the day before: what writing yesterday's lines just after midnight needs. How long
/// the lines themselves are kept is the operator's, as their log's is.
const KEPT_DAYS: u16 = 2;

/// The wall clock: the time since the Unix epoch, read where the host says.
pub trait WallClock: Send {
    fn since_epoch(&self) -> Duration;
}

/// Where a finished member-day goes.
pub trait RecordsPort: Send {
    fn write(&mut self, day: MemberDay);
}

/// How an exit records: the clock its days are read from, where they go, and how often it looks
/// for a day that has finished. No field has a default.
pub struct Recording {
    pub clock: Box<dyn WallClock>,
    pub port: Box<dyn RecordsPort>,
    pub every: Duration,
}

#[cfg(not(target_family = "wasm"))]
impl Recording {
    /// The system's clock, and one log line per member-day, looking every `every`.
    pub fn to_log(every: Duration) -> Self {
        Self {
            clock: Box::new(SystemClock),
            port: Box::new(LogLines),
            every,
        }
    }
}

#[cfg(not(target_family = "wasm"))]
struct SystemClock;

#[cfg(not(target_family = "wasm"))]
impl WallClock for SystemClock {
    /// A clock set before 1970 counts as the epoch.
    fn since_epoch(&self) -> Duration {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or(Duration::ZERO)
    }
}

#[cfg(not(target_family = "wasm"))]
struct LogLines;

#[cfg(not(target_family = "wasm"))]
impl RecordsPort for LogLines {
    fn write(&mut self, day: MemberDay) {
        log::info!(target: "citadel", "{day}");
    }
}

/// The records of one running exit. Dropping it (a clean stop, or the host dropping the exit)
/// writes the day that has not finished.
pub(super) struct Kept {
    records: ExitRecords,
    clock: Box<dyn WallClock>,
    port: Box<dyn RecordsPort>,
}

impl Kept {
    pub(super) fn new(recording: Recording) -> Self {
        Self {
            records: ExitRecords::new(KEPT_DAYS).expect("two days is a positive number"),
            clock: recording.clock,
            port: recording.port,
        }
    }

    /// Counts `len` bytes carried for `member`, now.
    pub(super) fn count(&mut self, member: u64, len: usize) {
        self.records.count(member, len, self.clock.since_epoch());
    }

    /// Writes every day that has finished, each once.
    pub(super) fn write_finished(&mut self) {
        for day in self.records.take_finished(self.clock.since_epoch()) {
            self.port.write(day);
        }
    }
}

impl Drop for Kept {
    fn drop(&mut self) {
        for day in self.records.take_all() {
            self.port.write(day);
        }
    }
}
