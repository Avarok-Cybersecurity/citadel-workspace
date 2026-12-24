use super::*;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

/// Steps a look-over began, and steps it finished: a step cut off in the middle is one that
/// began and never finished, as a write that may still land.
#[derive(Default)]
struct Progress {
    begun: AtomicUsize,
    done: AtomicUsize,
}

/// A look-over of `steps` steps, each a little slow.
fn slow_look_over(
    look_overs: &Arc<LookOvers>,
    cid: u64,
    steps: usize,
    progress: &Arc<Progress>,
) -> JoinHandle<()> {
    let (look_overs, progress) = (look_overs.clone(), progress.clone());
    tokio::spawn(async move {
        for _ in 0..steps {
            if look_overs.stopping(cid) {
                return;
            }
            let _ = progress.begun.fetch_add(1, Ordering::SeqCst);
            tokio::time::sleep(Duration::from_millis(20)).await;
            let _ = progress.done.fetch_add(1, Ordering::SeqCst);
        }
    })
}

// Paused time: these count steps against sleeps, and in real time Windows' ~15.6 ms timer
// granularity stretched each 20 ms step past what the sleep allowed (2 steps in 80 ms was 1).
#[tokio::test(start_paused = true)]
async fn ending_a_look_over_waits_for_the_step_it_is_on_and_stops_it_there() {
    let look_overs = Arc::new(LookOvers::default());
    let progress = Arc::new(Progress::default());
    look_overs.begin(7, slow_look_over(&look_overs, 7, 1000, &progress));
    tokio::time::sleep(Duration::from_millis(50)).await;

    look_overs.end(7).await;
    let stopped_at = progress.done.load(Ordering::SeqCst);
    assert!(stopped_at > 0 && stopped_at < 1000, "{stopped_at}");
    assert_eq!(
        progress.begun.load(Ordering::SeqCst),
        stopped_at,
        "the step it was on finished before end returned"
    );
    tokio::time::sleep(Duration::from_millis(60)).await;
    assert_eq!(
        progress.begun.load(Ordering::SeqCst),
        stopped_at,
        "nothing more is begun once end returns"
    );
}

// Paused time: these count steps against sleeps, and in real time Windows' ~15.6 ms timer
// granularity stretched each 20 ms step past what the sleep allowed (2 steps in 80 ms was 1).
#[tokio::test(start_paused = true)]
async fn ending_one_account_leaves_the_others_running_and_a_new_start_runs_again() {
    let look_overs = Arc::new(LookOvers::default());
    let (mine, theirs) = (Arc::<Progress>::default(), Arc::<Progress>::default());
    look_overs.begin(1, slow_look_over(&look_overs, 1, 1000, &mine));
    look_overs.begin(2, slow_look_over(&look_overs, 2, 3, &theirs));
    look_overs.end(1).await;
    assert!(!look_overs.stopping(2));
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(
        theirs.done.load(Ordering::SeqCst),
        3,
        "the other account's ran to its end"
    );

    let again = Arc::<Progress>::default();
    look_overs.begin(1, slow_look_over(&look_overs, 1, 2, &again));
    assert!(
        !look_overs.stopping(1),
        "an account taken in again is looked over again"
    );
    tokio::time::sleep(Duration::from_millis(80)).await;
    assert_eq!(again.done.load(Ordering::SeqCst), 2);
    look_overs.end(5).await;
}

/// Each start of an account's ILM begins a look-over, and a second window can start one while the
/// first still runs. Ending the account has to wait for both: the older one still writing after
/// the account's conversations are removed puts them back (a_deleted_account_takes_its_...).
#[tokio::test(start_paused = true)]
async fn ending_waits_for_an_older_look_over_still_running_beside_a_newer_one() {
    let look_overs = Arc::new(LookOvers::default());
    let (older, newer) = (Arc::<Progress>::default(), Arc::<Progress>::default());
    look_overs.begin(7, slow_look_over(&look_overs, 7, 1000, &older));
    while older.begun.load(Ordering::SeqCst) == 0 {
        tokio::task::yield_now().await;
    }
    look_overs.begin(7, slow_look_over(&look_overs, 7, 0, &newer));

    look_overs.end(7).await;
    let begun = older.begun.load(Ordering::SeqCst);
    assert_eq!(
        older.done.load(Ordering::SeqCst),
        begun,
        "the older look-over's step finished before end returned"
    );
    tokio::time::sleep(Duration::from_millis(60)).await;
    assert_eq!(
        older.begun.load(Ordering::SeqCst),
        begun,
        "the older look-over begins nothing once end returns"
    );
}
