//! A route that may not carry VPN made again on one that would, while VPN wants it (VPN plan 08
//! §8.3, threat 22; the owner's "upgrade on heal"). The remake is driven by the route it would
//! reach, not by why the current one refuses: a TURN route on a third party's relay, a volunteer
//! who does not relay VPN and a path the rule closes to VPN all ask, after the policy's backoff,
//! for a route that would carry it when one is at hand (make-before-break, carried out by
//! `moves`). That is a TURN route on our relays alone (`Relays::Ours`) where the rule lets VPN
//! take TURN, else the route both ends hold through a volunteer who relays VPN, which is also
//! taken once a try on our TURN left the route where it was. The order is the owner's rule: a
//! volunteer is taken by choice only on its measure, a tie goes to the path through no one's
//! device, and a path that could not be made is not a usable one.
//!
//! Each attempt that leaves the route where it was doubles the wait, up to the policy's bound,
//! and so does each due attempt that finds no such route at hand; the route keeps carrying
//! everything else meanwhile. It asks only while something on the connection wants VPN carried
//! (`vpn_want`), the route refuses it, no call or pin holds the route, and the pair can carry the
//! move. A route that carries VPN is never asked to move.
//!
//! The ask is a leg an end from before cannot read, so only a pair whose other end is at
//! `RELAY_CLASS_SINCE` runs this ([`read_by_both`]); the moves from a volunteer's route came with
//! its VPN channel, at `VOLUNTEER_VPN_SINCE`, the same release.

use std::future::Future;
use std::sync::Arc;

use citadel_crypt::ratchets::Ratchet;
use citadel_link::{Backoff, Clock, Millis};
use citadel_types::proto::vpn::VpnPathRefusal;

use super::context::P2pLinkContext;
use crate::constants::{protocol_version_at_least, RELAY_CLASS_SINCE, VOLUNTEER_VPN_SINCE};
use crate::macros::ContextRequirements;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::peer::p2p_path::P2pPathCell;
use crate::proto::session::CitadelSession;

/// Where a move would find a route that carries VPN.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) enum Toward {
    /// The route both ends hold through a volunteer who relays VPN (the PeerRelay stage).
    Volunteer,
    /// A TURN route made again on our relays alone.
    OurTurn,
}

/// What the loop reads of its pair at a moment.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) struct RemakeRoute {
    pub(crate) wanted: bool,
    /// Why VPN may not take the route now (`vpn_path_gate`).
    pub(crate) refusal: Option<VpnPathRefusal>,
    pub(crate) call_holds: bool,
    /// A pin holds the route: the person's choice of path, which the remake never overrides.
    pub(crate) pinned: bool,
    /// The pair carries moves, and its other end reads the ask.
    pub(crate) movable: bool,
    /// A TURN route on our relays would carry VPN: the rule lets VPN take TURN.
    pub(crate) our_turn: bool,
    /// Both ends hold a route through a volunteer who relays VPN, where the rule lets VPN go.
    pub(crate) volunteer: bool,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
enum Verdict {
    /// Nothing to make again: nothing wants VPN, the route carries it, or the pair cannot move.
    Idle,
    /// It would be made again, but a call or a pin holds the route.
    Held,
    /// It is made again, or waits for a route that would carry VPN when there is none.
    Remake,
}

impl RemakeRoute {
    fn verdict(&self) -> Verdict {
        match self.wanted && self.refusal.is_some() && self.movable {
            false => Verdict::Idle,
            true if self.call_holds || self.pinned => Verdict::Held,
            true => Verdict::Remake,
        }
    }

    /// Where the next attempt goes: our TURN first, and the volunteer's route when TURN may not
    /// carry VPN or the last attempt on it left the route where it was (a path that could not be
    /// made is not a usable one).
    fn toward(&self, last: Option<Toward>) -> Option<Toward> {
        let turn_failed = last == Some(Toward::OurTurn) && self.volunteer;
        match (self.our_turn && !turn_failed, self.volunteer) {
            (true, _) => Some(Toward::OurTurn),
            (false, true) => Some(Toward::Volunteer),
            (false, false) => None,
        }
    }
}

/// What the loop reads from its pair and does through it.
pub(crate) trait RemakePorts: ContextRequirements {
    fn route(&self) -> RemakeRoute;
    /// Asks for the route to be made again `toward` there.
    fn ask(&self, toward: Toward);
    /// Returns at the next change of the want or the route not yet seen; `false` once the
    /// connection has ended.
    fn changed(&mut self) -> impl Future<Output = bool> + Send + '_;
}

// An end that reads the ask also reads it from a volunteer's route (see the module docs).
const _: () = assert!(
    RELAY_CLASS_SINCE.0 == VOLUNTEER_VPN_SINCE.0
        && RELAY_CLASS_SINCE.1 == VOLUNTEER_VPN_SINCE.1
        && RELAY_CLASS_SINCE.2 == VOLUNTEER_VPN_SINCE.2
);

/// Records at launch whether the pair's other end, at `peer_version`, reads the ask.
pub(crate) fn read_by_both(cell: &P2pPathCell, peer_version: Option<u32>) {
    let both = protocol_version_at_least(peer_version, RELAY_CLASS_SINCE);
    cell.move_slot().vpn_wants().set_remake_read(both);
}

/// Runs the remake of the pair behind `ports` until its connection ends. `backoff` bounds the
/// waits: before the first attempt, and after each that left the route where it was.
pub(crate) async fn run_remake<P: RemakePorts>(
    mut ports: P,
    backoff: Backoff,
    clock: Arc<dyn Clock>,
) {
    let mut failures = 0u32;
    let mut due: Option<Millis> = None;
    let mut last: Option<Toward> = None;
    loop {
        let route = ports.route();
        let wake = match route.verdict() {
            Verdict::Idle => {
                (failures, due, last) = (0, None, None);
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
        let now = ports.route();
        if !(woke && route.verdict() == Verdict::Remake && now.verdict() == Verdict::Remake) {
            continue;
        }
        let toward = now.toward(last);
        (failures, due, last) = (failures.saturating_add(1), None, toward.or(last));
        match toward {
            Some(toward) => {
                log::info!(target: "citadel", "[PathSelect] VPN is wanted on a route that may not carry it; asking for one that would ({toward:?}, attempt {failures})");
                ports.ask(toward);
            }
            None => {
                log::debug!(target: "citadel", "[PathSelect] VPN is wanted on a route that may not carry it, and none that would is at hand (attempt {failures})");
            }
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

#[path = "relay_remake_ports.rs"]
mod ports;
pub(crate) use ports::CellPorts;

#[cfg(test)]
#[path = "relay_remake_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "relay_remake_volunteer_tests.rs"]
mod volunteer_tests;
