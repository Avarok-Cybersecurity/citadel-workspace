//! The look-over each start of an account's ILM sets going (kernel/conversations_io.rs), kept so
//! what removes the account's conversations can stop it first and wait for it: one still writing
//! afterwards puts a deleted account's messages back on disk.
//!
//! It is stopped between steps, never in the middle of one: a write cut off in the middle can still
//! land after the removal, and finishing the step it is on is what waiting for it means.

use parking_lot::Mutex;
use std::collections::{HashMap, HashSet};
use tokio::task::JoinHandle;

#[derive(Default)]
pub(crate) struct LookOvers {
    /// Every look-over of an account still running: a second window starts one while the first
    /// still runs, and both write.
    running: Mutex<HashMap<u64, Vec<JoinHandle<()>>>>,
    /// Accounts whose look-over is to stop at its next step.
    stopping: Mutex<HashSet<u64>>,
}

impl LookOvers {
    /// `cid`'s look-over is `task`. One already running for it runs on beside it, kept with it:
    /// `end` stops and waits for every one, not only the newest -- an older one left out of it
    /// wrote after the account's conversations were removed.
    pub(crate) fn begin(&self, cid: u64, task: JoinHandle<()>) {
        let _ = self.stopping.lock().remove(&cid);
        let mut running = self.running.lock();
        let tasks = running.entry(cid).or_default();
        tasks.retain(|task| !task.is_finished());
        tasks.push(task);
    }

    /// Whether `cid`'s look-over is to stop before its next step.
    pub(crate) fn stopping(&self, cid: u64) -> bool {
        self.stopping.lock().contains(&cid)
    }

    /// Stops every look-over of `cid` at its next step, and returns once all have stopped.
    pub(crate) async fn end(&self, cid: u64) {
        let _ = self.stopping.lock().insert(cid);
        let tasks = self.running.lock().remove(&cid).unwrap_or_default();
        for task in tasks {
            // A look-over that panicked has stopped as surely as one that returned.
            let _ = task.await;
        }
    }
}

#[cfg(test)]
#[path = "look_overs_tests.rs"]
mod tests;
