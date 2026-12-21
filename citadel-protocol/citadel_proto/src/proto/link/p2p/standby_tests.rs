//! The standby's measurement loop under a paused clock: it reads only while wanted, at most once
//! per [`MEASURE_EVERY`], and stops with its standby.

use super::*;
use crate::proto::peer::p2p_path::P2pPathCell;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

#[derive(Clone, Default)]
struct Counters(Arc<AtomicU64>);

impl StandbyCounters for Counters {
    fn closed(&self) -> bool {
        false
    }

    fn read(&self, at: Duration) -> LinkSample {
        self.0.fetch_add(1, Ordering::SeqCst);
        LinkSample {
            at,
            rtt: Some(Duration::from_millis(30)),
            sent_packets: 1,
            lost_packets: 0,
            sent_bytes: 0,
            received_bytes: 0,
            cwnd_bytes: None,
        }
    }
}

const WINDOW: Duration = Duration::from_secs(60);

async fn run_for(window: Duration) {
    citadel_io::tokio::time::sleep(window).await;
}

#[citadel_io::tokio::test(start_paused = true)]
async fn readings_run_only_while_wanted_and_at_a_bounded_rate() {
    let cell = P2pPathCell::server_relayed();
    let epoch = cell.standby_slot().kept(
        P2pRoute::Turn {
            relayed_both: false,
        },
        None,
    );
    let counters = Counters::default();
    let reads = counters.0.clone();
    let task = citadel_io::tokio::spawn(measure_until_changed(cell.clone(), counters, epoch));
    run_for(WINDOW).await;
    assert_eq!(
        reads.load(Ordering::SeqCst),
        0,
        "not wanted: nothing is read"
    );
    cell.standby_slot().set_wanted(true);
    run_for(WINDOW).await;
    let wanted_reads = reads.load(Ordering::SeqCst);
    let bound = WINDOW.as_secs() / MEASURE_EVERY.as_secs();
    assert!(
        (bound - 1..=bound).contains(&wanted_reads),
        "{wanted_reads} reads in {WINDOW:?}; at most one per {MEASURE_EVERY:?}"
    );
    cell.standby_slot().set_wanted(false);
    run_for(WINDOW).await;
    assert_eq!(
        reads.load(Ordering::SeqCst),
        wanted_reads,
        "stopped when no longer wanted"
    );
    cell.standby_slot().cleared();
    run_for(MEASURE_EVERY * 2).await;
    assert!(task.is_finished(), "the loop ends with its standby");
}
