//! A TURN route on a third party's relay made again on ours while VPN wants it (VPN plan 08
//! §8.3, threat 22): Cloudflare's terms forbid VPN traffic, so a connection whose only route is
//! on Cloudflare's relay carries none, and asks, after the policy's backoff, for a TURN route on
//! our relays alone (`MoveSlot::ask_our_relay`, carried out by `moves`, make-before-break). Each
//! attempt that leaves the route where it was doubles the wait, up to the policy's bound; the
//! route on Cloudflare keeps carrying everything else meanwhile.
//!
//! It asks only while all of these hold: something on the connection wants VPN carried
//! (`vpn_want`), the route is on TURN and not ours, the admin's rule lets VPN take TURN at all
//! (a closed rule is not opened by a move), no call holds the route, and the pair can carry the
//! move. A route on our relays is never asked to move, so this never takes one onto a third
//! party's; and the move it asks for allocates on our relays alone (`Relays::Ours`).
//!
//! The ask is a leg an end from before cannot read, so only a pair whose other end is at
//! `RELAY_CLASS_SINCE` runs this ([`read_by_both`]).

use std::future::Future;
use std::sync::Arc;

use citadel_crypt::ratchets::Ratchet;
use citadel_link::{Backoff, Clock, Millis};
use citadel_types::proto::{PathClass, RelayClass};

use super::context::P2pLinkContext;
use crate::constants::{protocol_version_at_least, RELAY_CLASS_SINCE};
use crate::macros::ContextRequirements;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::peer::p2p_path::route_changes::RouteChanges;
use crate::proto::peer::p2p_path::{P2pPath, P2pPathCell};
use crate::proto::session::CitadelSession;

/// What the loop reads of its pair at a moment.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) struct RemakeRoute {
    pub(crate) wanted: bool,
    pub(crate) path: P2pPath,
    pub(crate) owner: Option<RelayClass>,
    /// The admin's rule lets VPN traffic take TURN.
    pub(crate) rule_open: bool,
    pub(crate) call_holds: bool,
    /// The pair carries moves, and its other end reads the ask.
    pub(crate) movable: bool,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
enum Verdict {
    /// Nothing to make again: nothing wants VPN, the route is ours or not on TURN, the rule is
    /// closed, or the pair cannot move.
    Idle,
    /// It would be made again, but a call holds the route.
    Held,
    Remake,
}

impl RemakeRoute {
    fn verdict(&self) -> Verdict {
        let off_ours = self.path == P2pPath::Turn && self.owner != Some(RelayClass::Ours);
        match self.wanted && off_ours && self.rule_open && self.movable {
            false => Verdict::Idle,
            true if self.call_holds => Verdict::Held,
            true => Verdict::Remake,
        }
    }
}

/// What the loop reads from its pair and does through it.
pub(crate) trait RemakePorts: ContextRequirements {
    fn route(&self) -> RemakeRoute;
    /// Asks for the TURN route to be made again on our relays alone.
    fn ask(&self);
    /// Returns at the next change of the want or the route not yet seen; `false` once the
    /// connection has ended.
    fn changed(&mut self) -> impl Future<Output = bool> + Send + '_;
}

/// Records at launch whether the pair's other end, at `peer_version`, reads the ask.
pub(crate) fn read_by_both(cell: &P2pPathCell, peer_version: Option<u32>) {
    let both = protocol_version_at_least(peer_version, RELAY_CLASS_SINCE);
    cell.move_slot().vpn_wants().set_remake_read(both);
}

/// Runs the remake of the pair behind `ports` until its connection ends. `backoff` bounds the
/// waits: before the first ask, and after each that left the route off ours.
pub(crate) async fn run_remake<P: RemakePorts>(
    mut ports: P,
    backoff: Backoff,
    clock: Arc<dyn Clock>,
) {
    let mut failures = 0u32;
    let mut due: Option<Millis> = None;
    loop {
        let route = ports.route();
        let wake = match route.verdict() {
            Verdict::Idle => {
                (failures, due) = (0, None);
                None
            }
            Verdict::Held => Some(clock.now().after(backoff.first_wait)),
            Verdict::Remake => {
                Some(*due.get_or_insert_with(|| clock.now().after(backoff.wait(failures))))
            }
        };
        let Some(wake) = wake else {
            if !ports.changed().await {
                return;
            }
            continue;
        };
        let woke = citadel_io::tokio::select! {
            _ = clock.sleep_until(wake) => true,
            open = ports.changed() => match open {
                true => false,
                false => return,
            },
        };
        if woke && route.verdict() == Verdict::Remake && ports.route().verdict() == Verdict::Remake
        {
            log::info!(target: "citadel", "[PathSelect] VPN is wanted on a relay that may not carry it; asking for a route on ours (attempt {})", failures + 1);
            ports.ask();
            failures = failures.saturating_add(1);
            due = None;
        }
    }
}

/// Carries the remake of `ctx`'s pair on a managed node whose peer reads the ask; returns once
/// the connection ends. It runs beside the pair's moves, so otherwise it waits forever.
pub(crate) async fn carry<R: Ratchet, T: PlatformOps>(ctx: Arc<P2pLinkContext<R, T>>) {
    let links = CitadelSession::upgrade_weak(&ctx.session)
        .and_then(|session| session.session_manager.link_mode().managed().cloned());
    let Some(links) = links.filter(|_| ctx.cell.move_slot().vpn_wants().remake_read()) else {
        return std::future::pending().await;
    };
    let ports = CellPorts::of(&ctx.cell);
    run_remake(ports, links.policy().relay_remake, links.clock().clone()).await
}

struct CellPorts {
    cell: P2pPathCell,
    wants: citadel_io::tokio::sync::watch::Receiver<usize>,
    route: RouteChanges,
}

impl CellPorts {
    fn of(cell: &P2pPathCell) -> Self {
        Self {
            cell: cell.clone(),
            wants: cell.move_slot().vpn_wants().subscribe(),
            route: cell.route_changes(),
        }
    }
}

impl RemakePorts for CellPorts {
    fn route(&self) -> RemakeRoute {
        let slot = self.cell.move_slot();
        RemakeRoute {
            wanted: slot.vpn_wants().wanted(),
            path: self.cell.get(),
            owner: self.cell.relay_owner(),
            rule_open: self
                .cell
                .class_gates()
                .permits(P2pPath::Turn, PathClass::Vpn),
            call_holds: self.cell.release_slot().is_held(),
            movable: slot.can_move() && slot.vpn_wants().remake_read(),
        }
    }

    fn ask(&self) {
        self.cell.move_slot().ask_our_relay();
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

#[cfg(test)]
#[path = "relay_remake_tests.rs"]
mod tests;
