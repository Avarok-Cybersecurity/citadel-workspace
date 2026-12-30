//! The ask that a WebRTC pair look for its peer again ([`restart`](super::restart)), and when it
//! is made: once for one silence. A browser goes over to the pair a restart found only one to three
//! seconds later, and a restart before that puts it back on the pair that is dead. So a path that
//! stays silent after its restart is let go instead ([`RestartAsk::unheard`]): a connection opened
//! anew has no pair to hold on to and answers within half a second.

use std::future::Future;
use std::sync::atomic::{AtomicBool, Ordering};

use citadel_io::time::{Duration, Instant};
use citadel_io::tokio::sync::{watch, Notify};
use citadel_io::Mutex;

/// Why an end looks for its peer again.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Why {
    /// This device's network changed under a path.
    NetworkChanged,
    /// Nothing answers over the path that carries the connection.
    Silent,
}

/// How long after a restart the path is given to be heard from, on a line whose answers take
/// `patience` at the most: what waited behind the old path is sent again within a second.
fn settles(patience: Duration) -> Duration {
    const SENT_AGAIN_WITHIN: Duration = Duration::from_secs(1);
    SENT_AGAIN_WITHIN + patience
}

/// How long after ICE went over to another pair the peer is given to be heard on it. Two pages off
/// their VPNs heard each other 420 to 690 ms after it; a connection opened anew takes no longer.
const HEARD_WITHIN: Duration = Duration::from_millis(700);

#[derive(Default)]
pub(crate) struct RestartAsk {
    asked: AtomicBool,
    changed: Notify,
    stage: Mutex<Stage>,
    /// The two looked for each other again since the opening of their next path began.
    overtaken: watch::Sender<bool>,
}

#[derive(Clone, Copy, Default)]
enum Stage {
    #[default]
    None,
    UnderWay,
    Ended {
        at: Instant,
        /// When ICE first went over to another pair since.
        found: Option<Instant>,
    },
}

impl RestartAsk {
    /// Asks for a restart. Silence asks for one only, until the path has answered again
    /// ([`Self::proved`]); a network that changed again is answered by none that began before.
    /// `true` when asked now.
    pub(crate) fn ask(&self, why: Why) -> bool {
        if why == Why::Silent && !matches!(*self.stage.lock(), Stage::None) {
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
        self.overtaken.send_replace(true);
    }

    /// The two met, and open a path from the networks they are on now.
    pub(crate) fn opens(&self) {
        self.overtaken.send_replace(false);
    }

    /// Whether the two looked for each other again since: what was opening then stands on
    /// addresses that are gone. Both ends say the same, as both take part in every restart.
    pub(crate) fn is_overtaken(&self) -> bool {
        *self.overtaken.borrow()
    }

    /// `opening`, until the two look for each other again: `None` then. `moved` resolves when this
    /// end finds that its network changed, and asks for that.
    pub(super) async fn until_overtaken<O>(
        &self,
        opening: impl Future<Output = O>,
        moved: impl Future<Output = ()>,
    ) -> Option<O> {
        let mut overtaken = self.overtaken.subscribe();
        let ask = async {
            moved.await;
            let _ = self.ask(Why::NetworkChanged);
            std::future::pending::<()>().await
        };
        citadel_io::tokio::select! {
            opened = opening => Some(opened),
            Ok(_) = overtaken.wait_for(|overtaken| *overtaken) => None,
            () = ask => None,
        }
    }

    /// The path answers since: what silences it from now on is something new.
    pub(super) fn proved(&self) {
        let mut stage = self.stage.lock();
        if matches!(*stage, Stage::Ended { .. }) {
            *stage = Stage::None;
        }
    }

    /// ICE went over to another pair. Only the first time in one silence counts: a path that keeps
    /// moving is not held for it.
    pub(super) fn found(&self) {
        if let Stage::Ended { found, .. } = &mut *self.stage.lock() {
            found.get_or_insert_with(Instant::now);
        }
    }

    /// Whether a restart has ended and the path stayed silent for as long as its line needs, and as
    /// long as a pair found meanwhile needs.
    pub(super) fn unheard(&self, patience: Duration) -> bool {
        matches!(*self.stage.lock(), Stage::Ended { at, found }
            if at.elapsed() >= settles(patience)
                && found.is_none_or(|found| found.elapsed() >= HEARD_WITHIN))
    }

    /// Whether the path just lost had been looked for again and not been heard since. Asked once:
    /// what comes next is another path.
    pub(crate) fn fell_short(&self) -> bool {
        matches!(std::mem::take(&mut *self.stage.lock()), Stage::Ended { .. })
    }

    pub(super) fn ended(&self) {
        *self.stage.lock() = Stage::Ended {
            at: Instant::now(),
            found: None,
        };
    }
}

#[cfg(test)]
#[path = "restart_ask_tests.rs"]
mod tests;
