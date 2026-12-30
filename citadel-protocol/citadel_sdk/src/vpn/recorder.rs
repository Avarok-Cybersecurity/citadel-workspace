//! What an exit records of its members' connections while it runs (docs/plans/vpn/
//! 19-connection-records.md §19.2): each packet of a recorded member counted to its connection,
//! and what is over handed to the disk's thread ([`super::connection_writer`]).

use super::connection_log::{Keeping, RecordFiles};
use super::connection_writer::ConnectionWriter;
use citadel_io::time::Instant;
use citadel_vpn::{flow, CanRecord, Connections, PerMember, Way};
use std::time::Duration;

/// The disk is looked at this often though nothing is due: old files go as the day turns, and
/// one that could not be written is tried again.
const LOOK_EVERY: Duration = Duration::from_secs(60);
/// The least between two tries that members ask for.
const TRY_EVERY: Duration = Duration::from_secs(1);

/// How an exit records connections. No field has a default.
pub struct ConnectionRecording {
    pub files: Box<dyn RecordFiles>,
    /// The most the records may take on disk.
    pub most_bytes: u64,
    /// The exit's own limits for each member.
    pub per_member: PerMember,
    /// How often what is over is written.
    pub every: Duration,
}

pub(super) struct Recorder {
    connections: Connections,
    writer: ConnectionWriter,
    looked: Instant,
}

impl Recorder {
    /// `None` where a member may have no connection at all.
    pub(super) fn new(how: ConnectionRecording, days: u16, now: Duration) -> Option<Self> {
        let keeping = Keeping {
            days,
            most_bytes: how.most_bytes,
        };
        Some(Self {
            connections: Connections::new(how.per_member)?,
            writer: ConnectionWriter::start(how.files, keeping, now),
            looked: Instant::now(),
        })
    }

    pub(super) fn can_record(&self, member: u64) -> CanRecord {
        self.writer.can_record(member)
    }

    /// Counts a packet that crosses for `member`. `false`: it cannot be recorded, and must not
    /// pass.
    #[must_use]
    pub(super) fn carry(&mut self, member: u64, packet: &[u8], way: Way, now: Duration) -> bool {
        let of = |flow| self.connections.carry(member, flow, way, packet.len(), now);
        flow(packet, way).is_some_and(of)
    }

    /// `member`'s tunnel ended, or its connections are recorded no more.
    pub(super) fn end(&mut self, member: u64) {
        self.connections.end(member);
    }

    /// Hands over what is over by `now`.
    pub(super) fn write(&mut self, now: Duration) {
        self.connections.sweep(now);
        let due = self.connections.take_due();
        if !due.is_empty() || self.looked.elapsed() >= LOOK_EVERY {
            self.hand_over(due, now);
        }
    }

    /// A member asks and cannot be recorded: the disk is tried again.
    pub(super) fn try_again(&mut self, now: Duration) {
        if self.looked.elapsed() >= TRY_EVERY {
            let due = self.connections.take_due();
            self.hand_over(due, now);
        }
    }

    fn hand_over(&mut self, due: Vec<citadel_vpn::ConnectionRecord>, now: Duration) {
        self.looked = Instant::now();
        self.writer.write(due, now);
    }

    /// Returns once who can be recorded may have changed.
    pub(super) async fn answered(&mut self) {
        self.writer.answered().await;
    }

    /// The exit stops.
    pub(super) fn stop(&mut self, now: Duration) {
        self.connections.end_all();
        let due = self.connections.take_due();
        if !due.is_empty() {
            self.writer.write(due, now);
        }
    }
}
