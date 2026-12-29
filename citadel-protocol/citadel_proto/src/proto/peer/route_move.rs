//! A sideways move of a live connection from one P2P route onto another (topology P3b):
//! Direct to TURN or TURN to Direct, make-before-break.
//!
//! The new route is open, bound and sealed before this runs; it then replaces the old one in
//! the connection's slot in one step, and every message the peer has not acknowledged is sent
//! again on it ahead of anything new ([`LinkJournal`]), so nothing in flight on the old route
//! is lost and the receiver drops the copies it already delivered. Unlike an upgrade's attach,
//! no tie-breaker runs: both ends agreed the move and open the same connection.
//!
//! The old route is handed back still running: its end of the move decides when to stop it
//! (once both ends have moved) or keeps it warm, carrying nothing (a TURN allocation kept until
//! the call ends, owner decision 3).

use crate::proto::peer::link_journal::{JournaledMessage, LinkJournal};
use crate::proto::peer::p2p_conn_handler::DirectP2PRemote;
use crate::proto::peer::p2p_path::{P2pPathCell, P2pRoute};
use bytes::BytesMut;

/// Why a move was not made.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum MoveRefused {
    /// The connection is no longer on the route the move started from (it was lost, or another
    /// move or an upgrade replaced it). The new route was stopped.
    RouteChanged,
}

/// Puts `provisional` in `slot` in place of the route `from_route`, returning that route. Refused,
/// with `provisional` stopped, when the slot no longer holds `from_route`.
pub(crate) fn move_onto(
    slot: &mut Option<DirectP2PRemote>,
    mut provisional: DirectP2PRemote,
    from_route: u64,
    peer_cid: u64,
    journal: &mut LinkJournal,
    reseal: impl Fn(&JournaledMessage) -> Option<BytesMut>,
) -> Result<DirectP2PRemote, MoveRefused> {
    if slot.as_ref().map(|r| r.route_id) != Some(from_route) {
        if let Some(stopper) = provisional.stopper.take() {
            let _ = stopper.send(());
        }
        return Err(MoveRefused::RouteChanged);
    }
    let replayed = journal.replay_onto(&provisional.p2p_primary_stream, reseal);
    log::info!(target: "citadel", "Moved the connection to peer {peer_cid} onto route {}; re-sent {replayed} unacknowledged message(s) on it", provisional.route_id);
    let old = slot.replace(provisional);
    Ok(old.expect("checked above"))
}

/// Publishes the route now in `slot` as the connection's route `on`, named by what carries it:
/// a WebRTC data channel or QUIC, and the relay it runs on, as the route itself says. Found live:
/// a browser's direct route read "UDP (hole-punched)", the cell having no way to know.
pub(crate) fn publish(cell: &P2pPathCell, slot: &Option<DirectP2PRemote>, on: P2pRoute) {
    let (webrtc, relay) = slot.as_ref().map_or_else(Default::default, |route| {
        (route.webrtc, route.relay.clone())
    });
    cell.set_carried(on, webrtc, relay);
}

/// Ends a route a move left: its handler sees the stop as a replacement and leaves the
/// connection alone.
pub(crate) fn stop(mut route: DirectP2PRemote) {
    if let Some(stopper) = route.stopper.take() {
        let _ = stopper.send(());
    }
}

#[cfg(test)]
#[path = "route_move_tests.rs"]
mod tests;
