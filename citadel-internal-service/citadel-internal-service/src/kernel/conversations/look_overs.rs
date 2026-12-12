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
    running: Mutex<HashMap<u64, JoinHandle<()>>>,
    /// Accounts whose look-over is to stop at its next step.
    stopping: Mutex<HashSet<u64>>,
}

impl LookOvers {
    /// `cid`'s look-over is `task`. One already running for it is told to stop and left to.
    pub(crate) fn begin(&self, cid: u64, task: JoinHandle<()>) {
        let _ = self.stopping.lock().remove(&cid);
        let _previous = self.running.lock().insert(cid, task);
    }

    /// Whether `cid`'s look-over is to stop before its next step.
    pub(crate) fn stopping(&self, cid: u64) -> bool {
        self.stopping.lock().contains(&cid)
    }

    /// Stops `cid`'s look-over at its next step, and returns once it has stopped.
    pub(crate) async fn end(&self, cid: u64) {
        let _ = self.stopping.lock().insert(cid);
        let task = self.running.lock().remove(&cid);
        if let Some(task) = task {
            // A look-over that panicked has stopped as surely as one that returned.
            let _ = task.await;
        }
    }
}

#[cfg(test)]
#[path = "look_overs_tests.rs"]
mod tests;
