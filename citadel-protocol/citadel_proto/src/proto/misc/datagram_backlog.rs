//! How many datagrams wait for the transport, and a way to wait until few do.

use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::time::Duration;

use citadel_io::tokio::sync::Notify;
use citadel_io::{error, ErrorCode, NetworkError};

/// Datagrams that may wait while the transport still counts as having room.
const FEW: usize = 2;

/// How a datagram goes to the transport.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DatagramLane {
    /// Once the link has room for it.
    Waits,
    /// Ahead of those that wait, full link or not: its sender limits the rate itself. The
    /// transport takes it until far too much is on its way.
    Paced,
}

/// One backlog for each lane.
#[derive(Default)]
pub(crate) struct Backlogs {
    waits: DatagramBacklog,
    paced: DatagramBacklog,
    /// In microseconds; zero while the transport tells none.
    round_trip: AtomicU64,
}

impl Backlogs {
    pub(crate) fn set_round_trip(&self, round_trip: Option<Duration>) {
        let micros = round_trip.map_or(0, |time| time.as_micros() as u64);
        self.round_trip.store(micros, Ordering::Relaxed);
    }

    pub(crate) fn round_trip(&self) -> Option<Duration> {
        let micros = self.round_trip.load(Ordering::Relaxed);
        (micros > 0).then(|| Duration::from_micros(micros))
    }

    pub(crate) fn of(&self, lane: DatagramLane) -> &DatagramBacklog {
        match lane {
            DatagramLane::Waits => &self.waits,
            DatagramLane::Paced => &self.paced,
        }
    }
}

#[derive(Default)]
pub(crate) struct DatagramBacklog {
    waiting: AtomicUsize,
    ended: AtomicBool,
    changed: Notify,
}

impl DatagramBacklog {
    pub(crate) fn added(&self) {
        self.waiting.fetch_add(1, Ordering::AcqRel);
    }

    /// `count` datagrams are no longer waiting: sent, or given up on.
    pub(crate) fn done(&self, count: usize) {
        self.waiting.fetch_sub(count, Ordering::AcqRel);
        self.changed.notify_waiters();
    }

    /// Returns once fewer than [`FEW`] wait; fails once nothing will send them.
    pub(crate) async fn room(&self) -> Result<(), NetworkError> {
        loop {
            let changed = self.changed.notified();
            if self.ended.load(Ordering::Acquire) {
                return Err(error!(ErrorCode::UdpSinkRecvFailed));
            }
            if self.waiting.load(Ordering::Acquire) < FEW {
                return Ok(());
            }
            changed.await;
        }
    }
}

/// Held by the task that runs the channel, on every carrier: whoever waits for room is told when it ends.
pub(crate) struct SendsDatagrams(pub(crate) std::sync::Arc<Backlogs>);

impl Drop for SendsDatagrams {
    fn drop(&mut self) {
        for backlog in [&self.0.waits, &self.0.paced] {
            backlog.ended.store(true, Ordering::Release);
            backlog.changed.notify_waiters();
        }
    }
}
