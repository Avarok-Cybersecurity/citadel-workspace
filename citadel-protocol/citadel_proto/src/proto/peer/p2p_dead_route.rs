//! What a pair's moves know of a route that no longer answers (`link::p2p::follow`): which one it
//! is, whether a relayed route stands in for a direct one that died, and whether a TURN route may be replaced by another TURN route, which both ends must be
//! able to do ([`TURN_RENEWAL_SINCE`](crate::constants::TURN_RENEWAL_SINCE)).

use std::sync::atomic::{AtomicBool, Ordering};

use citadel_io::tokio::sync::{watch, Notify};
use citadel_io::Mutex;

#[derive(Default)]
pub(crate) struct DeadRoute {
    /// The route found dead, by its epoch (`P2pPathCell::route_epoch`).
    epoch: Mutex<Option<u64>>,
    found: Notify,
    /// The last direct route was found dead, and none has replaced it.
    direct: AtomicBool,
    renews: AtomicBool,
    /// Both ends are opening the relayed route that takes the current one's place.
    replacing: watch::Sender<bool>,
}

/// Lasts as long as the pair is opening its next route.
pub(crate) struct Replacing<'a>(&'a DeadRoute);

impl Drop for Replacing<'_> {
    fn drop(&mut self) {
        self.0.replacing.send_replace(false);
    }
}

impl DeadRoute {
    /// The route of `epoch` no longer answers.
    pub(crate) fn found(&self, epoch: u64) {
        *self.epoch.lock() = Some(epoch);
        self.found.notify_waiters();
    }

    /// Resolves once the route of `epoch` is found dead, leaving the finding to be taken.
    pub(crate) async fn is_found(&self, epoch: u64) {
        loop {
            let found = self.found.notified();
            if *self.epoch.lock() == Some(epoch) {
                return;
            }
            found.await;
        }
    }

    pub(crate) fn replacing(&self) -> Replacing<'_> {
        self.replacing.send_replace(true);
        Replacing(self)
    }

    /// Resolves once no route is being opened in the current one's place.
    pub(crate) async fn replaced(&self) {
        // Its sender is `self`.
        let _ = self
            .replacing
            .subscribe()
            .wait_for(|opening| !opening)
            .await;
    }

    /// The direct route died (`true`), or a new one is in place.
    pub(crate) fn set_direct(&self, died: bool) {
        self.direct.store(died, Ordering::Release);
    }

    pub(crate) fn direct_died(&self) -> bool {
        self.direct.load(Ordering::Acquire)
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

#[cfg(test)]
mod tests {
    use super::*;
    use citadel_io::tokio;

    #[tokio::test(start_paused = true)]
    async fn only_the_current_routes_death_ends_a_wait_for_it() {
        let dead = DeadRoute::default();
        let wait =
            || citadel_io::time::timeout(std::time::Duration::from_secs(1), dead.is_found(2));
        dead.found(1);
        assert!(wait().await.is_err(), "a finding about a route left since");
        let (ended, ()) = tokio::join!(wait(), async { dead.found(2) });
        assert!(ended.is_ok(), "found while waited for");
        assert!(wait().await.is_ok(), "found before");
        assert!(dead.take(2), "the finding is still there to be taken");
    }
}
