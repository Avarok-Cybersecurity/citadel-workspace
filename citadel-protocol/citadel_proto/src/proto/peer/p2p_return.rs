//! Moving a WebRTC pair back onto a direct route. When a lost direct route was replaced by its
//! warm relayed standby (`state_container::live_standby`), the pair rides a relay the operator
//! pays for, with no standby left. Once a direct route works again the pair moves back,
//! make-before-break: each end proves a direct-only route beside the relayed one and holds it
//! (`StateContainerInner::hold_return`), and only when both ends hold one does either move onto
//! it. The campaign then keeps a fresh standby beside it.
//!
//! **One end decides for both.** The end that leads the pair times the tries and asks on
//! [`WEBRTC_RETURN`]; the other answers. After a try each end says whether it proved its route,
//! and the leader decides ([`back`]) and tells the other, which does as told: both move, or both
//! drop what they hold and stay on the relay. The leader waits [`RETURN_SETTLE_WAIT`] for each
//! answer and the other end twice that for the decision; whoever hears nothing in time drops its
//! route and tries no more on this route. After a try that did not bring the pair back the
//! leader waits longer: [`RETURN_FIRST_WAIT`], doubling to [`RETURN_MAX_WAIT`].
//!
//! The first direct route needs none of this: until it attaches neither end has a route to
//! leave, and an end whose candidate is never proven closes it, which ends the other end's and
//! puts both back on the server relay, where the campaign's shared retry schedule takes over.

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
/// How long the leader waits for each answer when the pair settles a try.
pub(crate) const RETURN_SETTLE_WAIT: Duration = Duration::from_secs(10);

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

/// The leader's decision: the pair moves only when both ends proved their direct route.
pub(crate) fn back(proven: bool, peer_proven: bool) -> bool {
    proven && peer_proven
}

/// Tries the direct route with `try_direct` (which says whether this end proved and holds one)
/// and settles each try with `apply` (told whether to move onto the held route, it says whether
/// this end moved), until the pair is back on a direct route, and returns then. Never returns
/// once the peer can no longer be asked: the campaign's other branches decide what follows.
pub(crate) async fn back_to_direct<F: Future<Output = bool>>(
    app: &NetworkEndpoint,
    cell: &P2pPathCell,
    peer_cid: u64,
    leads: bool,
    mut try_direct: impl FnMut() -> F,
    mut apply: impl FnMut(bool) -> bool,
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
        let proven = try_direct().await;
        let decision = settle(app, leads, proven, RETURN_SETTLE_WAIT).await;
        let moved = apply(decision == Some(true));
        if moved {
            log::info!(target: "citadel", "The connection to peer {peer_cid} is back on a direct route");
            return;
        }
        if decision.is_none() {
            log::warn!(target: "citadel", "Peer {peer_cid} did not settle a move back to direct in time; staying on the relay");
            return std::future::pending().await;
        }
        log::info!(target: "citadel", "No direct route back to peer {peer_cid} yet; trying again in {:?}", next_wait(wait));
        wait = next_wait(wait);
    }
}

/// Settles one try: the leader hears whether the other end proved its route, decides
/// ([`back`]) and tells it; the other end answers and does as told. `None` when an answer or the
/// decision did not come in time (`wait` for each of the leader's two, twice that in all for the
/// other end), and then this end moves nowhere.
pub(crate) async fn settle(
    app: &NetworkEndpoint,
    leads: bool,
    proven: bool,
    wait: Duration,
) -> Option<bool> {
    let topic = app.on(WEBRTC_RETURN);
    if leads {
        let theirs = citadel_io::time::timeout(wait, topic.sync_exchange_payload(proven));
        let decision = back(proven, theirs.await.ok()?.ok()?);
        let told = citadel_io::time::timeout(wait, topic.sync_exchange_payload(decision));
        let _: bool = told.await.ok()?.ok()?;
        return Some(decision);
    }
    citadel_io::time::timeout(wait * 2, async {
        let _: bool = topic.sync_exchange_payload(proven).await.ok()?;
        topic.sync_exchange_payload(proven).await.ok()
    })
    .await
    .ok()?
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
