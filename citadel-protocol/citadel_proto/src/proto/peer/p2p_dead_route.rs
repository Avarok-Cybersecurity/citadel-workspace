//! What a pair's moves know of a route that no longer answers (`link::p2p::follow`): which one it
//! is, and whether a TURN route may be replaced by another TURN route, which both ends must be
//! able to do ([`TURN_RENEWAL_SINCE`](crate::constants::TURN_RENEWAL_SINCE)).

use std::sync::atomic::{AtomicBool, Ordering};

use citadel_io::Mutex;

#[derive(Default)]
pub(crate) struct DeadRoute {
    /// The route found dead, by its epoch (`P2pPathCell::route_epoch`).
    epoch: Mutex<Option<u64>>,
    renews: AtomicBool,
}

impl DeadRoute {
    /// The route of `epoch` no longer answers.
    pub(crate) fn found(&self, epoch: u64) {
        *self.epoch.lock() = Some(epoch);
    }

    /// Whether the route of `epoch`, the current one, was found dead. Asked once: a finding about
    /// a route left since is forgotten.
    pub(crate) fn take(&self, epoch: u64) -> bool {
        self.epoch.lock().take() == Some(epoch)
    }

    pub(crate) fn both_ends_renew(&self) {
        self.renews.store(true, Ordering::Release);
    }

    pub(crate) fn renews(&self) -> bool {
        self.renews.load(Ordering::Acquire)
    }
}
