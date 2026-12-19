//! Which failed rounds end a connection (`dead_link`): a running link's, at the threshold; never a
//! parked link's; and a link v3 can park only after its reattach grace, which a park or a
//! completed round stops and a later failure does not restart.

use super::*;
use crate::proto::link::RuntimeClock;
use citadel_io::tokio;
use citadel_io::tokio::task::JoinHandle;
use std::sync::atomic::{AtomicBool, Ordering};

/// The node's reattach grace in these tests; the clock is paused, so it costs nothing.
const GRACE: Duration = Duration::from_secs(300);

struct Rig {
    failed: watch::Sender<u32>,
    parked: watch::Sender<Option<u64>>,
    resumable: Arc<AtomicBool>,
    dead: JoinHandle<bool>,
}

/// A watched link; `managed` gives it the grace a link v3 can park is given, which applies
/// while `resumable` holds.
fn rig(managed: bool, resumable: bool) -> Rig {
    let (failed, failed_rx) = watch::channel(0u32);
    let (parked, parked_rx) = watch::channel(None);
    let resumable = Arc::new(AtomicBool::new(resumable));
    let reads = resumable.clone();
    let parking = managed.then(|| Parking {
        clock: Arc::new(RuntimeClock::new()) as Arc<dyn Clock>,
        grace: GRACE,
        resumable: Box::new(move || reads.load(Ordering::SeqCst)),
    });
    let dead = tokio::spawn(until_dead(Watched {
        failed: failed_rx,
        parked: parked_rx,
        parking,
    }));
    Rig {
        failed,
        parked,
        resumable,
        dead,
    }
}

impl Rig {
    async fn fail(&self, in_a_row: u32) {
        self.failed.send_replace(in_a_row);
        settle().await;
    }

    async fn park(&self, generation: Option<u64>) {
        self.parked.send_replace(generation);
        settle().await;
    }

    fn assert_alive(&self, when: &str) {
        assert!(!self.dead.is_finished(), "dead {when}");
    }

    async fn ended(self) -> bool {
        // Bounds a wait that should already have resolved; nothing here measures latency.
        tokio::time::timeout(Duration::from_secs(1), self.dead)
            .await
            .expect("still watching")
            .unwrap()
    }
}

/// Lets the watcher run to its next wait.
async fn settle() {
    for _ in 0..16 {
        tokio::task::yield_now().await;
    }
}

#[tokio::test(flavor = "current_thread", start_paused = true)]
async fn a_running_link_that_cannot_park_is_dead_at_the_threshold_and_not_before() {
    let link = rig(false, false);
    for in_a_row in 1..DEAD_AFTER_FAILED_ROUNDS {
        link.fail(in_a_row).await;
        link.assert_alive(&format!("after {in_a_row} failed round(s)"));
    }
    // A completed round in between starts the count again.
    link.fail(0).await;
    link.assert_alive("after a completed round");
    link.fail(DEAD_AFTER_FAILED_ROUNDS).await;
    assert!(link.ended().await, "not dead at the threshold");
}

/// Control: drop the `resumable` filter, and this link waits out a grace it will never use.
#[tokio::test(flavor = "current_thread", start_paused = true)]
async fn a_link_that_does_not_resume_by_proof_yet_is_dead_at_the_threshold() {
    let link = rig(true, false);
    link.fail(DEAD_AFTER_FAILED_ROUNDS).await;
    assert!(
        link.ended().await,
        "a link v3 cannot park was given its grace"
    );
}

#[tokio::test(flavor = "current_thread", start_paused = true)]
async fn a_link_whose_manager_ends_first_is_not_dead_running_or_parked() {
    let running = rig(false, false);
    running.fail(DEAD_AFTER_FAILED_ROUNDS - 1).await;
    let Rig { failed, dead, .. } = running;
    drop(failed);
    let ended = tokio::time::timeout(Duration::from_secs(1), dead).await;
    assert!(!ended.expect("still watching an ended manager").unwrap());

    let parked = rig(false, false);
    parked.park(Some(1)).await;
    let Rig { failed, dead, .. } = parked;
    drop(failed);
    let ended = tokio::time::timeout(Duration::from_secs(1), dead).await;
    assert!(!ended.expect("a parked link outlived its manager").unwrap());
}

/// Control: drop the park check, and the second round failed while parked ends the link; drop
/// the reset on resuming, and the first failure after it does.
#[tokio::test(flavor = "current_thread", start_paused = true)]
async fn rounds_failed_while_parked_are_not_counted_and_a_resumed_link_counts_afresh() {
    let link = rig(false, false);
    link.park(Some(1)).await;
    for in_a_row in 1..=DEAD_AFTER_FAILED_ROUNDS + 1 {
        link.fail(in_a_row).await;
        link.assert_alive(&format!("parked, after {in_a_row} failed round(s)"));
    }
    link.park(None).await;
    link.assert_alive("on resuming");
    let resumed_at = DEAD_AFTER_FAILED_ROUNDS + 1;
    for more in 1..DEAD_AFTER_FAILED_ROUNDS {
        link.fail(resumed_at + more).await;
        link.assert_alive(&format!("after {more} failed round(s) since it resumed"));
    }
    link.fail(resumed_at + DEAD_AFTER_FAILED_ROUNDS).await;
    assert!(
        link.ended().await,
        "a resumed link's own failures were not counted"
    );
}

/// Control: end at the threshold whatever the link, and it is dead at once; restart the grace on
/// each failure, and rounds failing every minute keep it alive for good.
#[tokio::test(flavor = "current_thread", start_paused = true)]
async fn a_link_v3_can_park_is_ended_after_its_grace_which_later_failures_do_not_restart() {
    let link = rig(true, true);
    link.fail(DEAD_AFTER_FAILED_ROUNDS).await;
    link.assert_alive("at the threshold, with its grace still to run");
    let mut in_a_row = DEAD_AFTER_FAILED_ROUNDS;
    let minute = Duration::from_secs(60);
    for _ in 0..4 {
        tokio::time::sleep(minute).await;
        in_a_row += 1;
        link.fail(in_a_row).await;
        link.assert_alive(&format!("{in_a_row} failed rounds in, within the grace"));
    }
    tokio::time::sleep(GRACE - minute * 4).await;
    settle().await;
    assert!(
        link.ended().await,
        "still failing past its grace, and not dead"
    );
}

/// The case the grace is for: a peer whose dropped session the server held, then parked.
/// Control: ignore a park during the grace, and the link is ended though it parked.
#[tokio::test(flavor = "current_thread", start_paused = true)]
async fn a_link_that_parks_or_recovers_within_its_grace_is_not_ended() {
    let parks = rig(true, true);
    parks.fail(DEAD_AFTER_FAILED_ROUNDS).await;
    tokio::time::sleep(GRACE / 2).await;
    parks.park(Some(1)).await;
    tokio::time::sleep(GRACE * 2).await;
    parks.assert_alive("while parked, past the grace it was given before");
    parks.park(None).await;
    parks.fail(DEAD_AFTER_FAILED_ROUNDS + 1).await;
    tokio::time::sleep(GRACE * 2).await;
    parks.assert_alive("one failure after it resumed");
    parks.resumable.store(false, Ordering::SeqCst);
    parks.fail(DEAD_AFTER_FAILED_ROUNDS * 2).await;
    assert!(parks.ended().await);

    let recovers = rig(true, true);
    recovers.fail(DEAD_AFTER_FAILED_ROUNDS).await;
    tokio::time::sleep(GRACE / 2).await;
    recovers.fail(0).await;
    tokio::time::sleep(GRACE * 2).await;
    recovers.assert_alive("after a round completed within its grace");
}
