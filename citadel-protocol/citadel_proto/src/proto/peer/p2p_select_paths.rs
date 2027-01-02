//! The paths a connection's selection can offer each class, and what it can see of them: the
//! plan's facts fixed at the key exchange, the class of the current path, and the candidates
//! reachable from it (split from `p2p_select_driver`).

use citadel_types::proto::volunteer::{volunteer_view, TunnelRoute};
use citadel_types::proto::{
    volunteer_beats_relay, volunteer_beats_turn, PathClasses, PathHealth, PathMeasurement,
    PathSwitchConfig, PathView, RankedPath, TrafficClass,
};

use super::p2p_outcome::{PathAttemptOutcome, PathStage};
use super::p2p_path::{P2pPath, P2pPathStatus};
use super::p2p_plan::{P2pPlan, PlanStep};
use super::p2p_select_standby::leg_of;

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
        // Back to TURN, make-before-break, when the volunteer must be left (§2.7).
        RankedPath::Volunteer => match facts.turn.filter(|_| movable) {
            Some(turn) => vec![view(turn, health(PathStage::Turn))],
            None => Vec::new(),
        },
    }
}

fn is_turn(path: RankedPath) -> bool {
    matches!(path, RankedPath::OwnedRelay | RankedPath::CloudflareTurn)
}

/// `others` with the route held through a volunteer, when the server's plan permits `traffic` on
/// it (`plan`: its classes on PeerRelay): from the server relay, where an upgrade's PeerRelay
/// stage takes it, and from TURN when the pair carries sideways moves (`movable`), where a move
/// takes it make-before-break (§2.7). Never from Direct, which no volunteer beats on cost.
pub(crate) fn with_volunteer(
    mut others: Vec<PathView>,
    current: RankedPath,
    route: Option<&TunnelRoute>,
    plan: PathClasses,
    traffic: TrafficClass,
    movable: bool,
) -> Vec<PathView> {
    if current == RankedPath::ServerRelay || (is_turn(current) && movable) {
        others.extend(route.and_then(|route| volunteer_view(route, plan, traffic)));
    }
    others
}

/// `views` with the pinned path marked failed when the last move to it could not reach it. Only
/// the pin reads it, which asks again anyway: automatic selection still tries such a path.
pub(crate) fn with_unreached_pin(
    mut views: Vec<PathView>,
    pin: Option<RankedPath>,
    could_not_reach: impl Fn(P2pPath) -> bool,
) -> Vec<PathView> {
    let unreached = |path: RankedPath| leg_of(path).is_some_and(&could_not_reach);
    for view in views.iter_mut().filter(|v| Some(v.path) == pin) {
        if view.health == PathHealth::Working && unreached(view.path) {
            view.health = PathHealth::Failed;
        }
    }
    views
}

/// Whether to leave the current path for the held route through a volunteer on its measure alone:
/// an established move, which does not wait for opportunistic upgrades. Off the server relay
/// against the relay's lower bound (`volunteer_beats_relay`); off a working TURN route against
/// that route's own measure (`volunteer_beats_turn`). Never against a pin of the class, and only
/// for a route that works; `route` is only ever offered from those two paths (`with_volunteer`).
pub(crate) fn established_volunteer(
    current: &PathView,
    pin: Option<RankedPath>,
    route: Option<&PathView>,
    c2s_srtt: Option<std::time::Duration>,
    cfg: &PathSwitchConfig,
) -> bool {
    let Some(v) = route.filter(|v| v.health == PathHealth::Working && pin.is_none()) else {
        return false;
    };
    match current.path {
        RankedPath::ServerRelay => volunteer_beats_relay(&v.measurement, c2s_srtt, cfg),
        turn if is_turn(turn) => {
            current.health == PathHealth::Working
                && volunteer_beats_turn(&v.measurement, &current.measurement, turn, cfg)
        }
        _ => false,
    }
}

/// The held route through a volunteer selection may take: none while VPN is wanted, the current
/// route carries it, and the held one would not, so no move by choice lands on a route that
/// refuses VPN (the remake would move it back, and each round is an outage).
pub(crate) fn selectable_volunteer(
    held: Option<TunnelRoute>,
    vpn_wanted: bool,
    vpn_carried: bool,
    held_carries_vpn: bool,
) -> Option<TunnelRoute> {
    held.filter(|_| !(vpn_wanted && vpn_carried) || held_carries_vpn)
}

/// The move selection may act on: a move onto the route through a volunteer waits until both
/// ends want it (`takes_stage`), and meanwhile the connection keeps the path it is on.
pub(crate) fn agreed_move(wanted: Option<RankedPath>, takes_stage: bool) -> Option<RankedPath> {
    wanted.filter(|to| *to != RankedPath::Volunteer || takes_stage)
}

#[cfg(test)]
#[path = "p2p_select_volunteer_tests.rs"]
mod volunteer_tests;

#[cfg(test)]
#[path = "p2p_select_volunteer_turn_tests.rs"]
mod volunteer_turn_tests;

/// What selection saw of a route through a volunteer, coarsely, for the `citadel::volunteer`
/// log: logged when it changes, with the measurements of that moment.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) struct VolunteerTrace {
    pub(crate) on: RankedPath,
    pub(crate) movable: bool,
    pub(crate) held: bool,
    pub(crate) held_measured: bool,
    pub(crate) current_measured: bool,
    pub(crate) wanted: Option<RankedPath>,
    pub(crate) both_want: bool,
}

impl VolunteerTrace {
    /// Logs `self` when it differs from `last`, and remembers it.
    pub(crate) fn log_change(
        self,
        last: &mut Option<Self>,
        current: &PathMeasurement,
        held: Option<&PathMeasurement>,
    ) {
        if self.held && *last != Some(self) {
            log::debug!(target: crate::proto::peer::volunteer::LOG_TARGET, "Selection with a held route: {self:?}; on {current:?}, held {held:?}");
        }
        *last = Some(self);
    }
}
