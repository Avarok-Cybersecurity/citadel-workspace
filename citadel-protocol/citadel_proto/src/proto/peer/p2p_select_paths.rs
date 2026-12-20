//! The paths a connection's selection can offer each class, and what it can see of them: the
//! plan's facts fixed at the key exchange, the class of the current path, and the candidates
//! reachable from it (split from `p2p_select_driver`).

use citadel_types::proto::volunteer::{volunteer_view, TunnelRoute};
use citadel_types::proto::{
    volunteer_beats_relay, PathClasses, PathHealth, PathMeasurement, PathSwitchConfig, PathView,
    RankedPath, TrafficClass,
};

use super::p2p_outcome::{PathAttemptOutcome, PathStage};
use super::p2p_path::{P2pPath, P2pPathStatus};
use super::p2p_plan::{P2pPlan, PlanStep};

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
        P2pPath::PeerRelay => RankedPath::Volunteer,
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

/// `others` with the route held through a volunteer, when the server's plan permits `traffic` on
/// it (`plan`: its classes on PeerRelay) and the connection is on the server relay: an upgrade's
/// PeerRelay stage takes it from there. Sideways moves onto it from a P2P route do not exist yet.
pub(crate) fn with_volunteer(
    mut others: Vec<PathView>,
    current: RankedPath,
    route: Option<&TunnelRoute>,
    plan: PathClasses,
    traffic: TrafficClass,
) -> Vec<PathView> {
    if current == RankedPath::ServerRelay {
        others.extend(route.and_then(|route| volunteer_view(route, plan, traffic)));
    }
    others
}

/// Whether to leave the server relay for the held route through a volunteer on its measure alone:
/// an established upgrade (`volunteer_beats_relay`), as leaving the relay for Direct or TURN is.
/// Only off the relay, never against a pin of the class, and only for a route that works.
pub(crate) fn established_volunteer(
    current: RankedPath,
    pin: Option<RankedPath>,
    route: Option<&PathView>,
    c2s_srtt: Option<std::time::Duration>,
    cfg: &PathSwitchConfig,
) -> bool {
    current == RankedPath::ServerRelay
        && pin.is_none()
        && route.is_some_and(|v| {
            v.health == PathHealth::Working && volunteer_beats_relay(&v.measurement, c2s_srtt, cfg)
        })
}

/// The move selection may act on: a move onto the route through a volunteer waits until both
/// ends want it (`takes_stage`), and meanwhile the connection keeps the path it is on.
pub(crate) fn agreed_move(wanted: Option<RankedPath>, takes_stage: bool) -> Option<RankedPath> {
    wanted.filter(|to| *to != RankedPath::Volunteer || takes_stage)
}

#[cfg(test)]
#[path = "p2p_select_volunteer_tests.rs"]
mod volunteer_tests;
