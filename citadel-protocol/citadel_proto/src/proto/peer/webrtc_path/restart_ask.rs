//! The ask that a WebRTC pair look for its peer again ([`restart`](super::restart)), and when it
//! is made: never again for the reason a restart under way already answers.

use std::sync::atomic::{AtomicBool, Ordering};

use citadel_io::time::{Duration, Instant};
use citadel_io::tokio::sync::Notify;
use citadel_io::Mutex;

/// Why an end looks for its peer again.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Why {
    /// This device's network changed under a path.
    NetworkChanged,
    /// Nothing answers over a path, on which an answer takes `patience` at the most.
    Silent { patience: Duration },
}

/// How long what a restart found has to be heard over, on a line whose answers take `patience` at
/// the most: what waited behind the old path is sent again within a second, and answered. Starting
/// again sooner throws away the path that is about to work; later leaves the pair silent where a
/// restart found nothing, as one does that a browser makes before it has noticed its new network.
fn settles(patience: Duration) -> Duration {
    const SENT_AGAIN_WITHIN: Duration = Duration::from_secs(1);
    SENT_AGAIN_WITHIN + patience
}

#[derive(Default)]
pub(crate) struct RestartAsk {
    asked: AtomicBool,
    changed: Notify,
    stage: Mutex<Stage>,
}

#[derive(Clone, Copy, Default)]
enum Stage {
    #[default]
    None,
    UnderWay,
    Ended(Instant),
}

impl RestartAsk {
    /// Asks for a restart, unless one that may still answer `why` is under way or has just ended.
    /// A network that changed again is answered by none that began before. `true` when asked now.
    pub(crate) fn ask(&self, why: Why) -> bool {
        let answered = |patience| match *self.stage.lock() {
            Stage::None => false,
            Stage::UnderWay => true,
            Stage::Ended(at) => at.elapsed() < settles(patience),
        };
        if matches!(why, Why::Silent { patience } if answered(patience)) {
            return false;
        }
        let new = !self.asked.swap(true, Ordering::AcqRel);
        self.changed.notify_one();
        new
    }

    /// Resolves once asked. The ask stands until a path begins to start again
    /// ([`Self::answered`]).
    pub(super) async fn asked(&self) {
        while !self.asked.load(Ordering::Acquire) {
            self.changed.notified().await;
        }
    }

    /// A path starts again from the network the device is on now: every ask so far is answered.
    pub(super) fn answered(&self) {
        self.asked.store(false, Ordering::Release);
    }

    pub(super) fn under_way(&self) {
        *self.stage.lock() = Stage::UnderWay;
    }

    /// The path answers since: what silences it from now on is something new.
    pub(super) fn proved(&self) {
        let mut stage = self.stage.lock();
        if matches!(*stage, Stage::Ended(_)) {
            *stage = Stage::None;
        }
    }

    pub(super) fn ended(&self) {
        *self.stage.lock() = Stage::Ended(Instant::now());
    }
}

#[cfg(test)]
#[path = "restart_ask_tests.rs"]
mod tests;
