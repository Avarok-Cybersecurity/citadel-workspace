//! Runs each traffic class's [`PathSelector`] for one connection and carries out what it asks
//! (P3 core). The pure half says which paths a class could move to from where it is and what to
//! do about a move; the loop observes the cell, publishes the selections on it, and acts.
//!
//! Only moves the SDK can make are offered, so a decision is never one nothing can carry out:
//! - off the server relay, by re-arming the campaign (`PathControl::upgrade`), which then runs
//!   the plan both peers were stamped with;
//! - off TURN to the server relay, by releasing the route (`PathControl::release`);
//! - sideways between Direct and TURN, both ways, make-before-break (`link::p2p::moves`), on a
//!   managed pair that agreed a stage order at its key exchange (P3b). Media never moves onto
//!   the server relay.
//!
//! The third runs only where both ends speak it; a pair with an older end keeps the first two.
//! A direct route's loss is handled as always: its probes demote it to the server relay.
//! The class that governs the connection's one route is media while a call holds it
//! (`PathControl::hold`), messaging otherwise.

use std::time::Duration;

use citadel_io::time::Instant;
use citadel_types::proto::{
    PathHealth, PathMeasurement, PathRanking, PathSelector, PathSwitchConfig, PathView, RankedPath,
    TrafficClass,
};

use super::p2p_outcome::{PathAttemptOutcome, PathStage};
use super::p2p_path::{P2pPath, P2pPathCell, P2pPathStatus};
use super::p2p_plan::{P2pPlan, PlanStep};
use super::p2p_rearm::PathControl;

/// How often the selectors look at the connection when nothing has changed.
pub(crate) const TICK: Duration = Duration::from_secs(2);

/// What the connection's plan can try, fixed at its key exchange.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct SelectFacts {
    pub(crate) direct: bool,
    /// The class of the TURN step's best-ranked relay, when the plan has one.
    pub(crate) turn: Option<RankedPath>,
}

impl SelectFacts {
    pub(crate) fn of(plan: &P2pPlan) -> Self {
        let turn = plan.steps.iter().find_map(|s| match &s.step {
            PlanStep::Turn(cfg) => Some(RankedPath::of_turn_relay(
                cfg.servers.iter().filter_map(|s| s.priority).min(),
            )),
            PlanStep::Direct => None,
        });
        Self {
            direct: plan.tries(PathStage::Direct),
            turn,
        }
    }
}

/// The class of the path `status` is on. A TURN route is ours or third-party by the priority
/// of the relay this end allocated on, else by the plan's relay (the peer allocated).
pub(crate) fn current_path(
    status: P2pPathStatus,
    relay_priority: Option<u8>,
    facts: SelectFacts,
) -> RankedPath {
    match status.path {
        P2pPath::Direct => RankedPath::Direct,
        P2pPath::ServerRelay => RankedPath::ServerRelay,
        P2pPath::Turn => match relay_priority {
            Some(p) => RankedPath::of_turn_relay(Some(p)),
            None => facts.turn.unwrap_or(RankedPath::CloudflareTurn),
        },
    }
}

/// The paths `traffic` could be moved to from `current`, each with what the last attempt said of
/// it; `movable`: whether the pair carries sideways moves. Media never moves onto the server
/// relay: it carries no datagrams.
pub(crate) fn reachable(
    current: RankedPath,
    traffic: TrafficClass,
    facts: SelectFacts,
    last: Option<&PathAttemptOutcome>,
    movable: bool,
) -> Vec<PathView> {
    let health = |stage| match last.and_then(|o| o.failure(stage)) {
        Some(_) => PathHealth::Failed,
        None => PathHealth::Working,
    };
    let view = |path, health| PathView {
        path,
        health,
        measurement: PathMeasurement::NONE,
    };
    match current {
        RankedPath::ServerRelay => {
            let direct = facts
                .direct
                .then(|| view(RankedPath::Direct, health(PathStage::Direct)));
            let turn = facts.turn.map(|t| view(t, health(PathStage::Turn)));
            direct.into_iter().chain(turn).collect()
        }
        RankedPath::OwnedRelay | RankedPath::CloudflareTurn => {
            let direct = (movable && facts.direct)
                .then(|| view(RankedPath::Direct, health(PathStage::Direct)));
            let relay = (traffic == TrafficClass::Reliable)
                .then(|| view(RankedPath::ServerRelay, PathHealth::Working));
            direct.into_iter().chain(relay).collect()
        }
        RankedPath::Direct => match facts.turn.filter(|_| movable) {
            Some(turn) => vec![view(turn, health(PathStage::Turn))],
            None => Vec::new(),
        },
        RankedPath::Volunteer => Vec::new(),
    }
}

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
        (P2pPath::Direct, _) if turn && movable => Some(Move::Sideways(P2pPath::Turn)),
        (P2pPath::Turn, RankedPath::ServerRelay) => Some(Move::Release),
        (P2pPath::ServerRelay, RankedPath::ServerRelay) => None,
        (P2pPath::ServerRelay, _) if !status.upgrading => Some(Move::Upgrade),
        _ => None,
    }
}

/// Starts the selection of `cell`'s connection; it ends with the connection.
pub(crate) fn spawn(
    cell: P2pPathCell,
    ranking: PathRanking,
    cfg: PathSwitchConfig,
    facts: SelectFacts,
) {
    cell.select_slot().set_policy(ranking.clone(), cfg.clone());
    spawn!(drive(cell, ranking, cfg, facts));
}

async fn drive(cell: P2pPathCell, ranking: PathRanking, cfg: PathSwitchConfig, facts: SelectFacts) {
    let started = Instant::now();
    let control = PathControl::new(cell.clone());
    let mut selectors = [
        PathSelector::new(TrafficClass::Reliable),
        PathSelector::new(TrafficClass::Unreliable),
    ];
    let mut paths = cell.subscribe();
    let mut acted: Option<Instant> = None;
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
        let now = started.elapsed();
        let mut published = cell.selections();
        let mut wanted = None;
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
            let step = selector.step(now, &current, &others, &ranking, &cfg);
            published.set(traffic, step.selection);
            if traffic == governing {
                wanted = step.move_to;
            }
        }
        cell.select_slot().publish(published);
        let rested = acted.is_none_or(|at| at.elapsed() >= cfg.min_stay);
        if let Some(action) = wanted
            .and_then(|to| move_for(status, to, movable))
            .filter(|_| rested)
        {
            acted = Some(Instant::now());
            carry_out(&cell, &control, action);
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
