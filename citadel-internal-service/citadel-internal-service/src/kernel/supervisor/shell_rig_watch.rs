//! Network-watch doubles for the shell rig: every watch opened reads one channel the test
//! drives, so a reopened watch carries on where the last one stopped.

use super::ports::{NetworkWatch, NetworkWatchSource};
use super::shell_rig::Call;
use super::types::NetworkChange;
use futures::future::BoxFuture;
use futures::FutureExt;
use std::sync::Arc;
use tokio::sync::{mpsc, Mutex};

/// How many of the next opens fail.
pub(super) type Failures = parking_lot::Mutex<usize>;

pub(super) enum WatchEvent {
    Change,
    /// The watch that is open ends.
    End,
}

type Events = Arc<Mutex<mpsc::UnboundedReceiver<WatchEvent>>>;

pub(super) struct FakeWatches {
    events: Events,
    log: mpsc::UnboundedSender<Call>,
    pub(super) failures: Failures,
}

impl FakeWatches {
    pub(super) fn new(
        log: mpsc::UnboundedSender<Call>,
    ) -> (Arc<Self>, mpsc::UnboundedSender<WatchEvent>) {
        let (events, rx) = mpsc::unbounded_channel();
        let watches = Arc::new(Self {
            events: Arc::new(Mutex::new(rx)),
            log,
            failures: Failures::default(),
        });
        (watches, events)
    }
}

impl NetworkWatchSource for FakeWatches {
    fn open(&self) -> Result<Box<dyn NetworkWatch>, String> {
        let mut failures = self.failures.lock();
        if let Some(left) = failures.checked_sub(1) {
            *failures = left;
            let _ = self.log.send(Call::OpenFailed);
            return Err("no route socket".to_string());
        }
        Ok(Box::new(ChannelWatch {
            events: self.events.clone(),
            log: self.log.clone(),
        }))
    }
}

struct ChannelWatch {
    events: Events,
    log: mpsc::UnboundedSender<Call>,
}

impl NetworkWatch for ChannelWatch {
    fn next_change(&mut self) -> BoxFuture<'_, Option<NetworkChange>> {
        async move {
            let event = self.events.lock().await.recv().await;
            match event {
                Some(WatchEvent::Change) => Some(NetworkChange::Lost),
                Some(WatchEvent::End) | None => {
                    let _ = self.log.send(Call::WatchEnded);
                    None
                }
            }
        }
        .boxed()
    }
}
