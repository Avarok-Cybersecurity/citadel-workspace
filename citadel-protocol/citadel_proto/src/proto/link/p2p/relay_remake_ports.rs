//! What the remake reads of a real connection and asks of it.

use citadel_io::tokio::sync::watch;
use citadel_types::proto::PathClass;

use super::{RemakePorts, RemakeRoute, Toward};
use crate::proto::peer::p2p_path::route_changes::RouteChanges;
use crate::proto::peer::p2p_path::{P2pPath, P2pPathCell};
use crate::proto::peer::p2p_path_select::Pins;

pub(crate) struct CellPorts {
    cell: P2pPathCell,
    wants: watch::Receiver<usize>,
    route: RouteChanges,
}

impl CellPorts {
    pub(crate) fn of(cell: &P2pPathCell) -> Self {
        Self {
            cell: cell.clone(),
            wants: cell.move_slot().vpn_wants().subscribe(),
            route: cell.route_changes(),
        }
    }
}

impl RemakePorts for CellPorts {
    fn route(&self) -> RemakeRoute {
        let (slot, gates) = (self.cell.move_slot(), self.cell.class_gates());
        // Only a route on TURN or through a volunteer moves sideways onto either.
        let moves = matches!(self.cell.get(), P2pPath::Turn | P2pPath::PeerRelay);
        RemakeRoute {
            wanted: slot.vpn_wants().wanted(),
            refusal: self.cell.vpn_refusal(),
            call_holds: self.cell.release_slot().is_held(),
            pinned: self.cell.select_slot().pins() != Pins::default(),
            movable: slot.can_move() && slot.vpn_wants().remake_read(),
            our_turn: moves && gates.permits(P2pPath::Turn, PathClass::Vpn),
            volunteer: moves
                && self.cell.both_hold().is_some()
                && self.cell.held_carries_vpn()
                && gates.permits(P2pPath::PeerRelay, PathClass::Vpn),
        }
    }

    fn ask(&self, toward: Toward) {
        match toward {
            Toward::Volunteer => self.cell.move_slot().ask(P2pPath::PeerRelay),
            Toward::OurTurn => self.cell.move_slot().ask_our_relay(),
        }
    }

    async fn changed(&mut self) -> bool {
        if self.cell.is_closed() {
            return false;
        }
        citadel_io::tokio::select! {
            seen = self.wants.changed() => seen.is_ok(),
            open = self.route.changed() => open,
        }
    }
}
