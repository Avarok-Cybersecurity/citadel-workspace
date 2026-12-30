//! Runs each traffic class's [`PathSelector`] for one connection and carries out what it asks
//! (P3 core). The pure half says which paths a class could move to from where it is and what to
//! do about a move; the loop observes the cell, publishes the selections on it, and acts.
//!
//! Only moves the SDK can make are offered, so a decision is never one nothing can carry out:
//! - off the server relay, by re-arming the campaign (`PathControl::upgrade`), which then runs
//!   the plan both peers were stamped with;
//! - off TURN to the server relay, by releasing the route (`PathControl::release`), once the route
//!   must be left: a pin to the server relay does not release a route that works (`PathSelector`);
//! - sideways between Direct and TURN, and between TURN and a volunteer, both ways,
//!   make-before-break (`link::p2p::moves`), on a managed pair that agreed a stage order at its
//!   key exchange (P3b). Media never moves onto the server relay.
//!
//! The third runs only where both ends speak it; a pair with an older end keeps the first two.
//! A route held through a volunteer is offered off the server relay, where the upgrade's PeerRelay
//! stage takes it (`link::p2p::order::volunteer_stage`), and off TURN, where a sideways move does.
//! A lost route is replaced by its warm standby (`link::p2p::standby`), else by the relay.
//! The class that governs the connection's one route is media while a call holds it
//! (`PathControl::hold`), messaging otherwise.

use std::time::Duration;

use citadel_io::time::Instant;
use citadel_types::proto::volunteer::bypasses_dwell;
use citadel_types::proto::{
    PathHealth, PathMeasurement, PathRanking, PathSelector, PathSwitchConfig, PathView, RankedPath,
    SelectWarning, TrafficClass,
};

use super::p2p_path::{P2pPath, P2pPathCell, P2pPathStatus};
use super::p2p_rearm::PathControl;
pub(crate) use super::p2p_select_paths::{
    agreed_move, current_path, established_volunteer, reachable, with_unreached_pin,
    with_volunteer, SelectFacts, VolunteerTrace,
};
use super::p2p_select_return::{prefers_direct, Relayed, ReturnToDirect};
use super::p2p_select_standby::{observe_standby, with_standby};
use crate::proto::state_container::SharedRtt;

/// How often the selectors look at the connection when nothing has changed.
pub(crate) const TICK: Duration = Duration::from_secs(2);

/// What to do to move the connection from `status` to `to`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Move {
    Upgrade,
    Release,
    /// Sideways, to this path (`link::p2p::moves`).
    Sideways(P2pPath),
}

/// The move that takes the route to `to`, if the SDK has one and it is not already under way;
/// `movable`: whether the pair carries sideways moves.
pub(crate) fn move_for(status: P2pPathStatus, to: RankedPath, movable: bool) -> Option<Move> {
    let turn = matches!(to, RankedPath::OwnedRelay | RankedPath::CloudflareTurn);
    match (status.path, to) {
        (P2pPath::Turn, RankedPath::Direct) if movable => Some(Move::Sideways(P2pPath::Direct)),
        (P2pPath::Turn, RankedPath::Volunteer) if movable => {
            Some(Move::Sideways(P2pPath::PeerRelay))
        }
        (P2pPath::Direct | P2pPath::PeerRelay, _) if turn && movable => {
            Some(Move::Sideways(P2pPath::Turn))
        }
        (P2pPath::Turn, RankedPath::ServerRelay) => Some(Move::Release),
        (P2pPath::ServerRelay, RankedPath::ServerRelay) => None,
        (P2pPath::ServerRelay, _) if !status.upgrading => Some(Move::Upgrade),
        _ => None,
    }
}

/// Whether a move may be made now: the last one has rested for `min_stay`, or the path in use
/// cannot be waited on (a volunteer winding down takes its tunnel with it).
pub(crate) fn may_act(
    since_last: Option<Duration>,
    current: PathHealth,
    cfg: &PathSwitchConfig,
) -> bool {
    since_last.is_none_or(|d| d >= cfg.min_stay) || bypasses_dwell(current)
}

/// Starts the selection of `cell`'s connection; it ends with the connection.
pub(crate) fn spawn(
    cell: P2pPathCell,
    ranking: PathRanking,
    cfg: PathSwitchConfig,
    facts: SelectFacts,
    c2s: SharedRtt,
) {
    cell.select_slot().set_policy(ranking.clone(), cfg.clone());
    spawn!(drive(cell, ranking, cfg, facts, c2s));
}

async fn drive(
    cell: P2pPathCell,
    ranking: PathRanking,
    cfg: PathSwitchConfig,
    facts: SelectFacts,
    c2s: SharedRtt,
) {
    let started = Instant::now();
    let control = PathControl::new(cell.clone());
    let mut selectors = [
        PathSelector::new(TrafficClass::Reliable),
        PathSelector::new(TrafficClass::Unreliable),
    ];
    let mut paths = cell.subscribe();
    let mut acted: Option<Instant> = None;
    let mut back = ReturnToDirect::new(cfg.min_stay);
    let mut traced = None;
    loop {
        let status = *paths.borrow_and_update();
        if status.closed {
            return;
        }
        let pins = cell.select_slot().pins();
        let priority = chosen_priority(&cell);
        let movable = cell.move_slot().can_move();
        let current = PathView {
            path: current_path(status, priority, facts),
            health: cell
                .move_slot()
                .draining(status.path)
                .map_or(PathHealth::Working, PathHealth::Draining),
            measurement: match status.is_p2p() {
                true => cell.measurement(),
                false => PathMeasurement::NONE,
            },
        };
        let governing = match cell.release_slot().is_held() {
            true => TrafficClass::Unreliable,
            false => TrafficClass::Reliable,
        };
        let last = cell.last_outcome();
        let standby = observe_standby(&cell, governing, &current, &cfg);
        let volunteer = cell.volunteer_slot().route();
        let peer_relay = cell.class_gates().on(P2pPath::PeerRelay);
        let now = started.elapsed();
        let mut published = cell.selections();
        let mut wanted = None;
        let waiting = cell.volunteer_slot().waiting_for_peer();
        for selector in &mut selectors {
            let traffic = selector.traffic();
            let pin = match traffic {
                TrafficClass::Reliable => pins.reliable,
                TrafficClass::Unreliable => pins.unreliable,
            };
            match pin {
                Some(path) if selector.pinned() != Some(path) => selector.pin(path),
                None if selector.pinned().is_some() => selector.unpin(),
                _ => {}
            }
            let others = reachable(current.path, traffic, facts, last.as_ref(), movable);
            let others = with_standby(others, standby);
            let others = with_volunteer(
                others,
                current.path,
                volunteer.as_ref(),
                peer_relay,
                traffic,
                movable,
            );
            let others =
                with_unreached_pin(others, pin, |leg| cell.move_slot().could_not_reach(leg));
            let step = selector.step(now, &current, &others, &ranking, &cfg);
            let mut selection = step.selection;
            if traffic == governing {
                wanted = step.move_to;
                let route = others.iter().find(|v| v.path == RankedPath::Volunteer);
                let srtt = c2s.lock().get();
                let pin = pin.filter(|_| !selection.overridden);
                if wanted.is_none() && established_volunteer(&current, pin, route, srtt, &cfg) {
                    wanted = Some(RankedPath::Volunteer);
                }
                if waiting {
                    selection.warning = Some(SelectWarning::WaitingForPeer);
                }
            }
            published.set(traffic, selection);
        }
        cell.select_slot().publish(published);
        let held = cell.volunteer_slot().route().map(|r| r.measurement);
        let trace = VolunteerTrace {
            on: current.path,
            movable,
            held: held.is_some(),
            held_measured: held.is_some_and(|m| m.rtt.is_some()),
            current_measured: current.measurement.rtt.is_some(),
            wanted,
            both_want: cell.volunteer_slot().takes_stage(),
        };
        trace.log_change(&mut traced, &current.measurement, held.as_ref());
        let volunteer = cell.volunteer_slot();
        volunteer.want(wanted == Some(RankedPath::Volunteer));
        let wanted = agreed_move(wanted, volunteer.takes_stage());
        let relayed = Relayed {
            in_call: governing == TrafficClass::Unreliable,
            stands_in: status.path == P2pPath::Turn && cell.move_slot().stands_in_for_direct(),
            direct_first: (movable && facts.direct && pins.unreliable.is_none())
                && prefers_direct(&ranking, current.path),
        };
        let rested = may_act(acted.map(|at| at.elapsed()), current.health, &cfg);
        if let Some(action) = wanted
            .and_then(|to| move_for(status, to, movable))
            .filter(|_| rested)
        {
            acted = Some(Instant::now());
            carry_out(&cell, &control, action);
        } else if back.is_due(now, relayed) {
            carry_out(&cell, &control, Move::Sideways(P2pPath::Direct));
        }
        citadel_io::tokio::select! {
            _ = citadel_io::time::sleep(TICK) => {}
            _ = cell.select_slot().pin_changed() => {}
            changed = paths.changed() => if changed.is_err() { return },
        }
    }
}

/// The priority of the relay this end allocated the current TURN route on, if it did.
fn chosen_priority(cell: &P2pPathCell) -> Option<u8> {
    let relay = cell.relay()?;
    cell.relay_samples()
        .into_iter()
        .find(|s| s.allocated && s.relay.as_ref() == Some(&relay))
        .and_then(|s| s.priority)
}

fn carry_out(cell: &P2pPathCell, control: &PathControl, action: Move) {
    match action {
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

#[cfg(test)]
#[path = "p2p_select_driver_tests.rs"]
mod tests;
