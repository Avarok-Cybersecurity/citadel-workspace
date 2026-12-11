//! The file-transfer streams this session's agent is moving, and how the ones
//! that ended did. Answers `HeldFileTransfers` (requests/file/held_transfers.rs).
//!
//! A page keeps a record of each transfer it shows; the agent keeps the
//! transfer. After a reload or an agent restart the page asks which it holds
//! rather than wait on ticks that may never come: a restarted agent holds none,
//! so the page can say the transfer stopped and offer to send it again. In
//! memory on purpose: it describes what this process is doing.

use citadel_internal_service_types::FinishedFileTransfer;
use parking_lot::Mutex;
use std::collections::{HashSet, VecDeque};
use std::sync::Arc;
use uuid::Uuid;

/// Enough to cover every transfer a page could still show as moving.
pub(crate) const FINISHED_KEPT: usize = 256;

#[derive(Default)]
pub(crate) struct Log {
    moving: HashSet<Uuid>,
    finished: VecDeque<FinishedFileTransfer>,
}

impl Log {
    pub(crate) fn begin(&mut self, request_id: Uuid) {
        self.finished.retain(|f| f.request_id != request_id);
        self.moving.insert(request_id);
    }

    pub(crate) fn end(&mut self, request_id: Uuid, complete: bool) {
        if !self.moving.remove(&request_id) {
            return;
        }
        if self.finished.len() == FINISHED_KEPT {
            self.finished.pop_front();
        }
        self.finished.push_back(FinishedFileTransfer {
            request_id,
            complete,
        });
    }

    /// Moving ids sorted, so an answer does not depend on hash order.
    pub(crate) fn snapshot(&self) -> (Vec<Uuid>, Vec<FinishedFileTransfer>) {
        let mut moving: Vec<Uuid> = self.moving.iter().copied().collect();
        moving.sort_unstable();
        (moving, self.finished.iter().cloned().collect())
    }
}

/// One session's log, shared with the tick-updater tasks that write it.
#[derive(Clone, Default)]
pub(crate) struct HeldTransfers(Arc<Mutex<Log>>);

impl HeldTransfers {
    /// Records `request_id` as moving until the returned guard is dropped.
    pub(crate) fn begin(&self, request_id: Uuid) -> Moving {
        self.0.lock().begin(request_id);
        Moving {
            log: self.clone(),
            request_id,
            complete: false,
        }
    }

    pub(crate) fn snapshot(&self) -> (Vec<Uuid>, Vec<FinishedFileTransfer>) {
        self.0.lock().snapshot()
    }
}

/// A stream in flight. However its task ends -- completed, failed, or dropped
/// by the SDK or the runtime -- dropping this records how.
pub(crate) struct Moving {
    log: HeldTransfers,
    request_id: Uuid,
    complete: bool,
}

impl Moving {
    pub(crate) fn completed(&mut self) {
        self.complete = true;
    }
}

impl Drop for Moving {
    fn drop(&mut self) {
        self.log.0.lock().end(self.request_id, self.complete);
    }
}

#[cfg(test)]
#[path = "held_transfers_tests.rs"]
mod tests;
