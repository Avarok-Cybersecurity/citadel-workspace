//! The network watch for a host with no route socket: the in-page agent's worker. What the
//! browser knows instead (online and offline, a connection change, the page shown again) is
//! forwarded by the page as a hint, and every open watch hears it as one network change.
//!
//! A hint is all a browser can say. It may not be a change at all (a page shown again on the
//! same network); the supervisor's answer to a change is a bounded server probe, so a false
//! hint costs one round trip, while a missed one leaves a dead link unnoticed until the next.

use crate::kernel::supervisor::ports::{NetworkWatch, NetworkWatchSource};
use crate::kernel::supervisor::types::NetworkChange;
use citadel_io::tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};
use futures::future::BoxFuture;
use futures::FutureExt;
use std::sync::{Arc, Mutex, PoisonError};

/// Where the host's hints arrive. Clones share one set of watches: the host keeps one to call
/// `notify`, and the service hands another to each account's supervisor as its watch source.
#[derive(Clone, Default)]
pub struct NetworkHints {
    watches: Arc<Mutex<Vec<UnboundedSender<NetworkChange>>>>,
}

impl NetworkHints {
    /// The network may have changed: every open watch reports one change.
    pub fn notify(&self, change: NetworkChange) {
        let mut watches = self.watches.lock().unwrap_or_else(PoisonError::into_inner);
        // A watch whose supervisor has stopped is dropped here, the first time it is not heard.
        watches.retain(|watch| watch.send(change).is_ok());
    }
}

impl NetworkWatchSource for NetworkHints {
    /// Never refused: a subscription has nothing that can fail to open, so a host with hints
    /// never reports the watch as retrying.
    fn open(&self) -> Result<Box<dyn NetworkWatch>, String> {
        let (watch, hints) = unbounded_channel();
        self.watches
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .push(watch);
        Ok(Box::new(HintWatch(hints)))
    }
}

struct HintWatch(UnboundedReceiver<NetworkChange>);

impl NetworkWatch for HintWatch {
    fn next_change(&mut self) -> BoxFuture<'_, Option<NetworkChange>> {
        async move {
            let mut change = self.0.recv().await?;
            // Going offline and back, or a connection change with the page shown again, arrives
            // as a burst; it is one change.
            while let Ok(more) = self.0.try_recv() {
                change = change.and(more);
            }
            Some(change)
        }
        .boxed()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_hint_is_one_change_for_every_open_watch() {
        let hints = NetworkHints::default();
        let mut first = hints.open().expect("a hint watch always opens");
        let mut second = hints.open().expect("a hint watch always opens");
        assert!(first.next_change().now_or_never().is_none(), "no hint yet");
        hints.notify(NetworkChange::Lost);
        hints.notify(NetworkChange::MaybeBack);
        assert_eq!(
            first.next_change().now_or_never(),
            Some(Some(NetworkChange::MaybeBack))
        );
        assert_eq!(
            second.next_change().now_or_never(),
            Some(Some(NetworkChange::MaybeBack))
        );
        // The burst was one change.
        assert!(first.next_change().now_or_never().is_none());
        hints.notify(NetworkChange::Lost);
        let lost = Some(Some(NetworkChange::Lost));
        assert_eq!(first.next_change().now_or_never(), lost);
    }

    #[test]
    fn a_closed_watch_is_forgotten_and_does_not_stop_the_others() {
        let hints = NetworkHints::default();
        drop(hints.open().expect("opens"));
        let mut live = hints.open().expect("opens");
        hints.notify(NetworkChange::MaybeBack);
        assert_eq!(hints.watches.lock().expect("unpoisoned").len(), 1);
        assert_eq!(
            live.next_change().now_or_never(),
            Some(Some(NetworkChange::MaybeBack))
        );
    }
}
