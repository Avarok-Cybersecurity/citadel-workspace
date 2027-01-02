//! What an exit records (docs/plans/vpn/07-exit.md §7.7): the bytes it carried for each member,
//! one line per member per UTC day, handed to a port the host passes. [`Recording::to_log`] is
//! the one adapter every host uses, so every exit writes the same line. Nothing is kept on disk;
//! two days are kept in memory, the day that is being written and the day before it. The
//! connections of members who are recorded go to [`super::recorder`], by the same clock.

use super::recorder::{ConnectionRecording, Recorder};
use citadel_vpn::{CanRecord, ExitRecords, MemberDay, Way};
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
    pub connections: ConnectionRecording,
}

#[cfg(not(target_family = "wasm"))]
impl Recording {
    /// The system's clock, and one log line per member-day, looking every `every`; connections
    /// as `connections` says.
    pub fn to_log(every: Duration, connections: ConnectionRecording) -> Self {
        Self {
            clock: Box::new(SystemClock),
            port: Box::new(LogLines),
            every,
            connections,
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
/// writes the day that has not finished, and the connections still open.
pub(super) struct Kept {
    records: ExitRecords,
    clock: Box<dyn WallClock>,
    port: Box<dyn RecordsPort>,
    connections: Option<Recorder>,
}

impl Kept {
    /// `days`: how long a connection's record is kept, as the exit offers it.
    pub(super) fn new(recording: Recording, days: u16) -> Self {
        let now = recording.clock.since_epoch();
        Self {
            records: ExitRecords::new(KEPT_DAYS).expect("two days is a positive number"),
            clock: recording.clock,
            port: recording.port,
            connections: Recorder::new(recording.connections, days, now),
        }
    }

    /// Counts `packet`, carried for `member`, and to its connection where `recorded`. `false`: it
    /// must not pass, and is counted nowhere.
    #[must_use]
    pub(super) fn carry(&mut self, member: u64, packet: &[u8], way: Way, recorded: bool) -> bool {
        let now = self.clock.since_epoch();
        if recorded {
            let connections = self.connections.as_mut();
            if !connections.is_some_and(|c| c.carry(member, packet, way, now)) {
                return false;
            }
        }
        self.records.count(member, packet.len(), now);
        true
    }

    /// Writes every day that has finished, each once.
    pub(super) fn write_finished(&mut self) {
        for day in self.records.take_finished(self.clock.since_epoch()) {
            self.port.write(day);
        }
    }

    pub(super) fn can_record(&self, member: u64) -> CanRecord {
        let connections = self.connections.as_ref();
        connections.map_or(CanRecord::No, |c| c.can_record(member))
    }

    /// `member`'s connections are recorded no more.
    pub(super) fn end_connections(&mut self, member: u64) {
        if let Some(connections) = &mut self.connections {
            connections.end(member);
        }
    }

    pub(super) fn write_connections(&mut self) {
        if let Some(connections) = &mut self.connections {
            connections.write(self.clock.since_epoch());
        }
    }

    pub(super) fn try_again(&mut self) {
        if let Some(connections) = &mut self.connections {
            connections.try_again(self.clock.since_epoch());
        }
    }

    /// Returns once who can be recorded may have changed.
    pub(super) async fn answered(&mut self) {
        match &mut self.connections {
            Some(connections) => connections.answered().await,
            None => std::future::pending().await,
        }
    }
}

impl Drop for Kept {
    fn drop(&mut self) {
        for day in self.records.take_all() {
            self.port.write(day);
        }
        if let Some(connections) = &mut self.connections {
            connections.stop(self.clock.since_epoch());
        }
    }
}
