//! A hook on a server answering a peer signal while it reads its session map: it holds there
//! until a writer of the session manager is queued behind it, the interleaving in which a second
//! read on the same thread would wait on that writer and the writer on the first read.
//!
//! Multi-threaded native builds only, as its one caller is: the single-threaded build's session
//! manager is a `RefCell`, which has no queued writer to wait for.
#![cfg(all(feature = "multi-threaded", not(target_family = "wasm")))]

use super::lock;
use citadel_io::tokio::sync::mpsc;
use std::collections::HashMap;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

/// How long a held read waits for a writer before it gives up and reports none.
const WRITER_DEADLINE: Duration = Duration::from_secs(10);

/// What a held read reports, in order.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HeldRead {
    /// The server is reading its session map to answer the requester.
    Arrived,
    /// A writer of the session manager is queued behind the read; the read goes on.
    WriterQueued,
    /// No writer came within [`WRITER_DEADLINE`]; the read went on.
    NoWriter,
}

static HELD_READS: OnceLock<std::sync::Mutex<HashMap<u64, mpsc::UnboundedSender<HeldRead>>>> =
    OnceLock::new();

/// Holds the server's next answer to a signal `requester_cid` posted inside its read of the
/// session map, until a writer of the session manager queues behind it.
pub fn hold_answer_until_a_writer_queues(requester_cid: u64) -> mpsc::UnboundedReceiver<HeldRead> {
    let (tx, rx) = mpsc::unbounded_channel();
    let _ = lock(&HELD_READS, HashMap::new).insert(requester_cid, tx);
    rx
}

/// Called holding the session manager's read lock; `writer_queued` tells whether a writer waits.
pub(crate) fn answering(requester_cid: u64, writer_queued: impl Fn() -> bool) {
    let Some(report) = lock(&HELD_READS, HashMap::new).remove(&requester_cid) else {
        return;
    };
    let _ = report.send(HeldRead::Arrived);
    let since = Instant::now();
    while !writer_queued() {
        if since.elapsed() > WRITER_DEADLINE {
            let _ = report.send(HeldRead::NoWriter);
            return;
        }
        std::thread::sleep(Duration::from_millis(1));
    }
    let _ = report.send(HeldRead::WriterQueued);
}
