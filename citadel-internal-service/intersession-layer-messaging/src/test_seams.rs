//! A hook a test holds an instance at, to force an ordering the network produces only sometimes.
//! Compiled only with the `test-seams` feature, which only test crates turn on.
//!
//! State is process-global and keyed by account (its `Debug` form), which is unique per test.

use citadel_io::tokio::sync::watch;
use std::collections::HashMap;
use std::fmt::Debug;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

struct Held {
    released: watch::Receiver<bool>,
    stopped: watch::Sender<bool>,
    cut_short: watch::Sender<bool>,
}

static HELD: OnceLock<Mutex<HashMap<String, Held>>> = OnceLock::new();

fn held() -> std::sync::MutexGuard<'static, HashMap<String, Held>> {
    HELD.get_or_init(Default::default)
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Holds every delivery to `account` after the application has it and before the store records
/// it, until the returned handle is dropped.
pub fn hold_recording(account: impl Debug) -> RecordingHold {
    let key = format!("{account:?}");
    let (release, released) = watch::channel(false);
    let (stopped_tx, stopped) = watch::channel(false);
    let (cut_tx, cut_short) = watch::channel(false);
    let _ = held().insert(
        key.clone(),
        Held {
            released,
            stopped: stopped_tx,
            cut_short: cut_tx,
        },
    );
    RecordingHold {
        key,
        release,
        stopped,
        cut_short,
    }
}

/// A hold placed by [`hold_recording`]. Dropping it lets the held recordings go on.
pub struct RecordingHold {
    key: String,
    release: watch::Sender<bool>,
    stopped: watch::Receiver<bool>,
    cut_short: watch::Receiver<bool>,
}

impl RecordingHold {
    /// Once the instance was told to stop while a delivery waited here (a delivery cut short was).
    pub async fn stopped(&mut self) {
        let _ = self.stopped.wait_for(|stopped| *stopped).await;
    }

    /// Once a delivery held here was dropped before it was let go.
    pub async fn cut_short(&mut self) {
        let _ = self.cut_short.wait_for(|cut| *cut).await;
    }
}

impl Drop for RecordingHold {
    fn drop(&mut self) {
        let _ = held().remove(&self.key);
        let _ = self.release.send(true);
    }
}

/// Reports, when dropped before it is let go, that the held delivery was stopped and cut short.
struct Waiting(Option<(watch::Sender<bool>, watch::Sender<bool>)>);

impl Drop for Waiting {
    fn drop(&mut self) {
        if let Some((stopped, cut_short)) = self.0.take() {
            let _ = stopped.send(true);
            let _ = cut_short.send(true);
        }
    }
}

pub(crate) async fn recording_held(account: impl Debug, running: &AtomicBool) {
    let entry = held().get(&format!("{account:?}")).map(|held| {
        (
            held.released.clone(),
            held.stopped.clone(),
            held.cut_short.clone(),
        )
    });
    let Some((mut released, stopped, cut_short)) = entry else {
        return;
    };
    let mut waiting = Waiting(Some((stopped.clone(), cut_short)));
    while !*released.borrow() {
        if !running.load(Ordering::SeqCst) {
            let _ = stopped.send(true);
        }
        let _ =
            citadel_io::tokio::time::timeout(Duration::from_millis(10), released.changed()).await;
    }
    waiting.0 = None;
}
