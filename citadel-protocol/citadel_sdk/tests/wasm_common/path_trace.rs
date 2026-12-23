//! What a connection's path did after its direct route was cut, sampled, so a bound that expires
//! says what each end saw and when, not only that it was late. Both ends of the standby test run
//! in one page, so they share one clock: the instant of the cut.

use std::sync::{Arc, OnceLock};
use std::time::Duration;

use citadel_io::time::Instant;
use citadel_sdk::prelude::{P2pPath, P2pPathCell};
use futures::FutureExt;
use wasm_bindgen_test::console_log;

/// How often a waiting end records its path, besides every change it is told of.
pub const SAMPLE_EVERY: Duration = Duration::from_millis(500);

/// When the direct route was cut: the zero both ends' traces count from.
#[derive(Clone, Default)]
pub struct CutClock(Arc<OnceLock<Instant>>);

impl CutClock {
    pub fn cut_now(&self) {
        let _ = self.0.set(Instant::now());
    }

    /// Prints what `end` reached, and when, against the cut.
    pub fn note(&self, end: &str, what: &str) {
        console_log!("{end}, {}: {what}", self.since_cut());
    }

    fn since_cut(&self) -> String {
        self.0.get().map_or_else(
            || "before the cut".to_string(),
            |cut| format!("{} ms after the cut", cut.elapsed().as_millis()),
        )
    }
}

/// Follows `end`'s path until it reads `to`, within `bound`; it must never read ServerRelay.
/// Every change and every [`SAMPLE_EVERY`] is recorded with its time from the cut. The trace
/// is printed when the path arrives, and is the panic message when it does not.
pub async fn moves_onto(
    end: &str,
    cell: &P2pPathCell,
    to: P2pPath,
    bound: Duration,
    clock: &CutClock,
) {
    let mut changes = cell.subscribe();
    let started = Instant::now();
    let mut trace: Vec<String> = Vec::new();
    loop {
        let path = changes.borrow_and_update().path;
        let standby = cell.warm_standby();
        trace.push(format!(
            "{end}, {}: path {path:?}, warm standby {standby:?}",
            clock.since_cut()
        ));
        assert_ne!(
            path,
            P2pPath::ServerRelay,
            "{end}: the connection fell to the server relay\n{}",
            trace.join("\n")
        );
        if path == to {
            console_log!("{end} reached {to:?}:\n{}", trace.join("\n"));
            return;
        }
        let waited = started.elapsed();
        if waited >= bound {
            panic!(
                "{end}: the path moved onto {to:?}: not within {bound:?}\n{}",
                trace.join("\n")
            );
        }
        futures::select! {
            changed = changes.changed().fuse() => changed.expect("the connection is live"),
            _ = citadel_io::time::sleep(SAMPLE_EVERY.min(bound - waited)).fuse() => {}
        }
    }
}
