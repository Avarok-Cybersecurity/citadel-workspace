//! Carries out what the selection driver decided.
use super::Move;
#[cfg(not(target_family = "wasm"))]
use crate::proto::peer::p2p_move_ipv6::ipv4_before_relay;
use crate::proto::peer::p2p_path::{P2pPath, P2pPathCell};
use crate::proto::peer::p2p_rearm::PathControl;

/// `from`: the path the route leaves, and whether it breached its floor.
#[cfg_attr(target_family = "wasm", allow(unused_variables))]
pub(super) fn carry_out(
    cell: &P2pPathCell,
    control: &PathControl,
    action: Move,
    from: (P2pPath, bool),
) {
    match action {
        #[cfg(not(target_family = "wasm"))]
        Move::Sideways(P2pPath::Turn) if from.1 && ipv4_before_relay(cell.move_slot(), from.0) => {}
        Move::Sideways(to) => {
            log::info!(target: "citadel", "[PathSelect] Moving the route to {to:?}, make-before-break");
            cell.move_slot().ask(to);
        }
        Move::Release => {
            control.release();
            log::info!(target: "citadel", "[PathSelect] Releasing the TURN route for the server relay");
        }
        Move::Upgrade => match control.upgrade(false) {
            Ok(()) => log::info!(target: "citadel", "[PathSelect] Re-arming the campaign"),
            Err(err) => log::info!(target: "citadel", "[PathSelect] Cannot re-arm: {err:?}"),
        },
    }
}
