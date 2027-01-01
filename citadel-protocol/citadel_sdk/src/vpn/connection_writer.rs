//! Writes an exit's connection records on a thread of its own (docs/plans/vpn/
//! 19-connection-records.md §19.8), so a slow disk holds up no packet. What is handed over is
//! bounded: a disk that leaves too much, or anything for too long, unwritten counts as one that
//! cannot be written.

use super::connection_log::{ConnectionLog, Keeping, RecordFiles, Verdict};
use citadel_io::time::Instant;
use citadel_io::tokio::sync::watch;
use citadel_vpn::{CanRecord, ConnectionRecord};
use std::io;
use std::sync::mpsc;
use std::time::Duration;

/// The most records that wait for the disk before nobody is recorded further.
const MOST_WAITING: usize = 65_536;
/// How long the disk may take for what it was handed.
const STUCK_AFTER: Duration = Duration::from_secs(60);
/// How long an exit that stops waits for its last records to be written.
const LAST_WRITE: Duration = Duration::from_secs(2);

struct Batch {
    due: Vec<ConnectionRecord>,
    /// The wall clock, since the Unix epoch.
    now: Duration,
}

/// What the thread last answered.
#[derive(Clone, Default)]
struct Answer {
    /// `None` before it looked at the files.
    verdict: Option<Verdict>,
    /// The batches and the records it is done with.
    batches: u64,
    records: usize,
}

pub(super) struct ConnectionWriter {
    /// `None` once it is over: the thread did not start, or ended.
    batches: Option<mpsc::Sender<Batch>>,
    answers: watch::Receiver<Answer>,
    ended: mpsc::Receiver<()>,
    handed: (u64, usize),
    /// Since when the disk owes an answer without having given any.
    owes_since: Instant,
}

impl ConnectionWriter {
    /// Starts the thread, which first looks at the files there are by `now`.
    pub(super) fn start(files: Box<dyn RecordFiles>, keeping: Keeping, now: Duration) -> Self {
        let (batches, work) = mpsc::channel();
        let (says, answers) = watch::channel(Answer::default());
        let (over, ended) = mpsc::channel();
        let run = move || {
            write_all(files, keeping, now, work, says);
            drop(over);
        };
        let thread = std::thread::Builder::new().name("vpn-records".into());
        let batches = match thread.spawn(run) {
            Ok(_detached) => Some(batches),
            Err(why) => {
                nobody(&why);
                None
            }
        };
        Self {
            batches,
            answers,
            ended,
            // Looking at the files counts as the first batch.
            handed: (1, 0),
            owes_since: Instant::now(),
        }
    }

    pub(super) fn can_record(&self, member: u64) -> CanRecord {
        let answer = self.answers.borrow();
        let waiting = self.handed.1 - answer.records;
        let stuck = self.is_busy(&answer) && self.owes_since.elapsed() >= STUCK_AFTER;
        if self.batches.is_none() || waiting > MOST_WAITING || stuck {
            return CanRecord::No;
        }
        match answer.verdict.as_ref().map(|verdict| verdict.of(member)) {
            None => CanRecord::NotYet,
            Some(Ok(())) => CanRecord::Yes,
            Some(Err(_)) => CanRecord::No,
        }
    }

    fn is_busy(&self, answer: &Answer) -> bool {
        answer.batches < self.handed.0
    }

    /// Hands `due` over. Nothing due: has the disk tried again, unless it is busy.
    pub(super) fn write(&mut self, due: Vec<ConnectionRecord>, now: Duration) {
        let busy = self.is_busy(&self.answers.borrow());
        if due.is_empty() && busy {
            return;
        }
        if !busy {
            self.owes_since = Instant::now();
        }
        let Some(batches) = &self.batches else {
            return;
        };
        let records = due.len();
        if batches.send(Batch { due, now }).is_ok() {
            self.handed.0 += 1;
            self.handed.1 += records;
        }
    }

    /// Returns once the disk has answered.
    pub(super) async fn answered(&mut self) {
        if self.batches.is_none() {
            return std::future::pending().await;
        }
        match self.answers.changed().await {
            Ok(()) => self.owes_since = Instant::now(),
            Err(_) => {
                nobody(&io::Error::other("the thread that writes them ended"));
                self.batches = None;
            }
        }
    }
}

impl Drop for ConnectionWriter {
    /// Leaves the thread to write what it was handed, and waits a moment for it: the exit may be
    /// started again on the same files, or the process may be about to end.
    fn drop(&mut self) {
        if self.batches.take().is_none() {
            return;
        }
        if self.ended.recv_timeout(LAST_WRITE) == Err(mpsc::RecvTimeoutError::Timeout) {
            let waiting = self.handed.1 - self.answers.borrow().records;
            log::error!(target: "citadel", "vpn exit: it stops while the disk still has {waiting} connection records to take");
        }
    }
}

fn nobody(why: &io::Error) {
    log::error!(target: "citadel", "vpn exit: connection records cannot be written, and nobody who is recorded is served: {why}");
}

/// The thread: ends once the exit is gone and everything it handed over was tried.
fn write_all(
    files: Box<dyn RecordFiles>,
    keeping: Keeping,
    now: Duration,
    work: mpsc::Receiver<Batch>,
    says: watch::Sender<Answer>,
) {
    let mut log = ConnectionLog::open(files, keeping, now);
    let mut done = (1, 0);
    loop {
        let _ = says.send_replace(Answer {
            verdict: Some(log.verdict()),
            batches: done.0,
            records: done.1,
        });
        let Ok(Batch { due, now }) = work.recv() else {
            return;
        };
        done.0 += 1;
        done.1 += due.len();
        log.write(due, now);
    }
}
