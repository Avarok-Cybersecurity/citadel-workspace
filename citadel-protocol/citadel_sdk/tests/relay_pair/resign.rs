//! What the resigning end of a parked pair does ([`super::park`]): its heal runs out on its own
//! clock, and it reads what the link brings it; and what its resume joins at the parked end.

use super::park::STEP_WITHIN;
use crate::common::NodeState;
use citadel_io::tokio;
use citadel_sdk::prelude::{P2pPathCell, PeerResponse, SecBuffer};
use citadel_sdk::test_common::ManualClock;
use futures::StreamExt;
use std::sync::atomic::Ordering;
use std::time::Duration;

/// How far the resigning end's clock moves per tick while its heal runs out: small against the
/// grace its parked links wait out on the same clock.
const HEAL_TICK: Duration = Duration::from_secs(2);
/// At most this many ticks: 120s, past the heal's whole backoff (62s over its attempts) and well
/// short of the 300s grace its parked links wait out.
const HEAL_TICKS: u32 = 60;

/// Moves this end's clock on until its heal runs out and its session ends, never as far as the
/// grace its parked links wait out. The clock stops there: a session signed in later runs on it
/// too.
pub async fn heal_runs_out(state: &NodeState, clock: &ManualClock) {
    let mut ticks = 0;
    tokio::time::timeout(STEP_WITHIN, async {
        while state.c2s_disconnect_count.load(Ordering::SeqCst) == 0 {
            if ticks < HEAL_TICKS {
                clock.advance(HEAL_TICK);
                ticks += 1;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    })
    .await
    .expect("the heal never ended the session");
}

/// The next message on `rx`, named `what` if it never comes.
pub async fn next(
    rx: &mut (impl futures::Stream<Item = SecBuffer> + Unpin),
    what: &str,
) -> SecBuffer {
    tokio::time::timeout(STEP_WITHIN, rx.next())
        .await
        .unwrap_or_else(|_| panic!("{what} never arrived"))
        .unwrap_or_else(|| panic!("the link ended before {what}"))
}

/// The disconnects this end's application was told of for a carried link that did not resume.
pub fn unresumed(end_state: &NodeState) -> usize {
    end_state
        .p2p_disconnect_responses
        .lock()
        .unwrap()
        .iter()
        .filter(|r| matches!(r, Some(PeerResponse::Disconnected(why)) if why.ends_with("was not resumed")))
        .count()
}

/// The parked end's count of routes joined by proof, read once parked (`at_park`), after the
/// resume: one more, or two when a join answered here lost its confirmation to the cut, which the
/// resume commits by naming the link that join left the resumer on (P2P.md §6, "Lost
/// confirmation"). A copy the relay replays is refused, which the misrelay tests assert apart.
pub fn joined_by_the_resume(cell: &P2pPathCell, at_park: u64, who: &str) {
    let now = cell.routes_joined_by_proof().expect("resumes by proof");
    let joined = now.checked_sub(at_park);
    assert!(
        matches!(joined, Some(1 | 2)),
        "{who}: the resume joined {joined:?} routes by proof"
    );
}
