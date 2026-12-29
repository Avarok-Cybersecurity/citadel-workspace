//! The ask that a WebRTC pair look for its peer again ([`restart`](super::restart)).

use std::sync::atomic::{AtomicBool, Ordering};

use citadel_io::tokio::sync::Notify;

#[derive(Default)]
pub(crate) struct RestartAsk {
    asked: AtomicBool,
    changed: Notify,
}

impl RestartAsk {
    pub(crate) fn ask(&self) {
        self.asked.store(true, Ordering::Release);
        self.changed.notify_one();
    }

    /// Resolves once asked, leaving the ask for [`Self::take`].
    pub(super) async fn asked(&self) {
        while !self.asked.load(Ordering::Acquire) {
            self.changed.notified().await;
        }
    }

    pub(super) fn take(&self) -> bool {
        self.asked.swap(false, Ordering::AcqRel)
    }
}
