//! Leaving a peer route found dead (`follow`), by means every managed peer already takes part in,
//! over the server relay:
//! - a direct one by a sideways move to TURN (`moves`), where the pair carries moves;
//! - a TURN one by the same move to another TURN route, where both ends can;
//! - any other TURN one by releasing it on both ends (`release`) and asking for the next route
//!   (`PathControl::upgrade_for`), a call's in media's order.
//!
//! A direct route of a pair that carries no moves waits for its idle limit, as it always did.

use citadel_types::proto::TrafficClass;

use crate::proto::peer::p2p_path::{P2pPath, P2pPathCell};
use crate::proto::peer::p2p_rearm::PathControl;

/// Whether there is a call on the connection that its route is left for as soon as its packets go
/// unanswered. A peer that replaces no TURN route holds a dead one to its idle limit and takes no
/// part in another before then, so there both ends wait for that limit and meet again after it.
pub(crate) fn for_a_call(cell: &P2pPathCell) -> bool {
    cell.release_slot().is_held() && (cell.get() != P2pPath::Turn || cell.move_slot().dead.renews())
}

/// Gives the connection's dead route up. `end` ends it, which puts its standby in its place.
pub(crate) async fn give_up(cell: &P2pPathCell, moved: bool, end: impl FnOnce()) {
    let (slot, epoch) = (cell.move_slot(), cell.route_epoch());
    slot.dead.found(epoch);
    if cell.get() == P2pPath::Direct {
        slot.dead.set_direct(true);
    }
    // The pair may be opening its next route already: an end that goes elsewhere ends that.
    slot.dead.replaced().await;
    if cell.route_epoch() != epoch {
        return;
    }
    // A standby stands on the network that is gone, where the device left one.
    match cell.warm_standby() {
        Some(standby) if !moved => {
            log::info!(target: "citadel", "The {:?} route no longer answers; going on over its warm {standby:?} standby", cell.get());
            end();
        }
        _ => leave(cell).await,
    }
}

/// Leaves the connection's dead route for the next one.
pub(crate) async fn leave(cell: &P2pPathCell) {
    let path = cell.status().path;
    log::info!(target: "citadel", "The {path:?} route no longer answers; leaving it");
    let slot = cell.move_slot();
    let move_to_turn = || {
        slot.dead.found(cell.route_epoch());
        slot.ask(P2pPath::Turn);
    };
    match path {
        P2pPath::Direct if slot.can_move() => move_to_turn(),
        P2pPath::Turn if slot.can_move() && slot.dead.renews() => move_to_turn(),
        P2pPath::Turn => start_over(cell).await,
        P2pPath::Direct | P2pPath::PeerRelay | P2pPath::ServerRelay => {}
    }
}

/// Releases the TURN route on both ends and asks for the next one, from the server relay. Also
/// one a tunnel wants VPN on, which [`PathControl::release`] keeps: it carries nothing any more.
pub(crate) async fn start_over(cell: &P2pPathCell) {
    let control = PathControl::new(cell.clone());
    let status = cell.status();
    if !status.closed && status.path == P2pPath::Turn {
        cell.release_slot().request();
    }
    let _ = cell
        .subscribe()
        .wait_for(|s| s.closed || s.path != P2pPath::Turn)
        .await;
    let traffic = match cell.release_slot().is_held() {
        true => TrafficClass::Unreliable,
        false => TrafficClass::Reliable,
    };
    if let Err(err) = control.upgrade_for(traffic, true) {
        log::info!(target: "citadel", "No new route after the network changed: {err:?}");
    }
}

#[cfg(test)]
#[path = "leaving_tests.rs"]
mod tests;
