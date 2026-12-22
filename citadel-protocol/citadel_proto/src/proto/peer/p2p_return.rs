//! Moving a WebRTC pair back onto a direct route. When a lost direct route was replaced by its
//! warm relayed standby (`state_container::live_standby`), the pair rides a relay the operator
//! pays for, with no standby left. Once a direct route works again the pair moves back,
//! make-before-break: a direct-only attempt runs beside the relayed route, and only once it is
//! proven does it take the relayed route's place (`StateContainerInner::return_onto`). The
//! campaign then keeps a fresh standby beside it.
//!
//! The end that leads the pair times the tries and asks on [`WEBRTC_RETURN`]; the other
//! answers. Each says whether it is on a relayed route; the pair tries only when both are, then
//! each says whether it moved, and the pair is back only when both did. After a try that did
//! not bring it back the leader waits longer: [`RETURN_FIRST_WAIT`], doubling to
//! [`RETURN_MAX_WAIT`].

use std::future::Future;
use std::time::Duration;

use netbeam::sync::network_endpoint::NetworkEndpoint;

use super::coordination::WEBRTC_RETURN;
use super::p2p_outcome::PathStage;
use super::p2p_path::{P2pPath, P2pPathCell};
use super::p2p_plan::P2pPlan;
use super::p2p_standby_open::plan_of;

/// How long after the move onto the relayed route the pair first tries the direct one again.
pub(crate) const RETURN_FIRST_WAIT: Duration = Duration::from_secs(5);
/// The longest wait between tries: a direct route that keeps failing is tried this seldom.
pub(crate) const RETURN_MAX_WAIT: Duration = Duration::from_secs(300);

/// The plan of a return attempt: `plan`'s direct steps alone. `None` when it has none.
pub(crate) fn return_plan(plan: &P2pPlan) -> Option<P2pPlan> {
    plan_of(plan, |stage| stage == PathStage::Direct)
}

/// The wait before the next try, after one that waited `waited` and did not bring the pair back.
pub(crate) fn next_wait(waited: Duration) -> Duration {
    (waited * 2).min(RETURN_MAX_WAIT)
}

/// Whether the pair tries: both ends are on the relayed route.
pub(crate) fn tries(mine: bool, theirs: bool) -> bool {
    mine && theirs
}

/// Whether the pair is back: both ends moved onto the direct route.
pub(crate) fn back(moved: bool, peer_moved: bool) -> bool {
    moved && peer_moved
}

/// Tries the direct route with `try_direct` (which says whether this end moved onto it) until
/// the pair is back on one, and returns then. Never returns once the peer can no longer be
/// asked: the campaign's other branches decide what follows.
pub(crate) async fn back_to_direct<F: Future<Output = bool>>(
    app: &NetworkEndpoint,
    cell: &P2pPathCell,
    peer_cid: u64,
    leads: bool,
    mut try_direct: impl FnMut() -> F,
) {
    let topic = app.on(WEBRTC_RETURN);
    let mut wait = RETURN_FIRST_WAIT;
    loop {
        if leads {
            on_relay(cell).await;
            citadel_io::time::sleep(wait).await;
        }
        let mine = cell.get() == P2pPath::Turn;
        let Ok(theirs) = topic.sync_exchange_payload(mine).await else {
            return std::future::pending().await;
        };
        if !tries(mine, theirs) {
            continue;
        }
        let moved = try_direct().await;
        let Ok(peer_moved) = topic.sync_exchange_payload(moved).await else {
            return std::future::pending().await;
        };
        if back(moved, peer_moved) {
            log::info!(target: "citadel", "The connection to peer {peer_cid} is back on a direct route");
            return;
        }
        log::info!(target: "citadel", "No direct route back to peer {peer_cid} yet (moved: {moved}, peer moved: {peer_moved}); trying again in {:?}", next_wait(wait));
        wait = next_wait(wait);
    }
}

/// Resolves once `cell` reads a relayed route.
async fn on_relay(cell: &P2pPathCell) {
    let mut changes = cell.subscribe();
    while changes.borrow_and_update().path != P2pPath::Turn {
        if changes.changed().await.is_err() {
            return std::future::pending().await;
        }
    }
}

#[cfg(test)]
#[path = "p2p_return_tests.rs"]
mod tests;
