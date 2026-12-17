//! The SDK's own drain source (topology P3c): a TURN route this end allocated is drained once
//! its allocation is going away (a renewal refused, or granted too short a lifetime: the relay
//! is refreshing it away), so the selection moves the route off it make-before-break while it
//! still works, instead of losing it when it lapses. The warm standby on that relay is drained
//! the same way, and released rather than promoted (`P2pPathCell::drain_relay`).
//!
//! The application's sources (a workspace relay disabled or deleted by an admin, an owned relay
//! pool marking a relay draining) call `P2pPathCell::drain_relay` or `PathControl::drain_relay`.

use citadel_types::proto::DrainReason;
use citadel_wire::udp_traversal::turn_relay::TurnRelayIdentity;

use super::turn::Renewal;
use crate::proto::peer::p2p_path::P2pPathCell;

/// Drains whatever rides `relay` on `cell` once `renewal` says its allocation is going away.
/// Ends with the allocation (its sender dropped) or the connection.
pub(crate) fn drain_when_going_away(
    cell: P2pPathCell,
    relay: TurnRelayIdentity,
    mut renewal: Renewal,
) {
    spawn!(async move {
        loop {
            if *renewal.borrow_and_update() {
                if cell.drain_relay(&relay, DrainReason::RelayShuttingDown) {
                    log::info!(target: "citadel", "Draining the route on relay {relay:?}: its allocation is going away");
                }
                return;
            }
            if renewal.changed().await.is_err() || cell.is_closed() {
                return;
            }
        }
    });
}

#[cfg(test)]
#[path = "drain_tests.rs"]
mod tests;
