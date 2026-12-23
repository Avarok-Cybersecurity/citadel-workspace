//! What one P2P attempt tries, in which order, and for how long: the steps of a connection's
//! upgrade campaign.
//!
//! With a plan the server stamped into the key exchange (see `kex_path`), both peers build their
//! steps from it: each planned path before the server relay, with that path's own attempt
//! timeout. Without one (the server has no path policy), each peer plans alone with
//! [`plan_p2p`]: its own TURN config and the NAT verdict, 30 s per stage.
//! Pure: no I/O, no clock.

use std::time::Duration;

use citadel_types::proto::{EffectivePlan, PathKind};
use citadel_wire::udp_traversal::turn_relay::{TurnPolicy, TurnRelayConfig};

use super::p2p_outcome::{PathPlanKind, PathStage};

/// The attempt timeout of each stage of a plan made without a stamped plan: the hole punch with
/// its QUIC handshake, and one relay attempt (allocation, signalling, probing and the handshake).
pub(crate) const LEGACY_DIRECT_TIMEOUT: Duration = citadel_types::proto::timing::P2P_STAGE_TIMEOUT;
pub(crate) const LEGACY_TURN_TIMEOUT: Duration = citadel_types::proto::timing::P2P_STAGE_TIMEOUT;

/// One path to try.
#[derive(Clone, Debug)]
pub(crate) enum PlanStep {
    /// Hole punch, then QUIC over the punched socket.
    Direct,
    /// QUIC through a TURN relay.
    Turn(TurnRelayConfig),
}

impl PlanStep {
    pub(crate) fn stage(&self) -> PathStage {
        match self {
            PlanStep::Direct => PathStage::Direct,
            PlanStep::Turn(_) => PathStage::Turn,
        }
    }
}

/// A step and how long it may take.
#[derive(Clone, Debug)]
pub(crate) struct TimedStep {
    pub(crate) step: PlanStep,
    #[cfg_attr(
        target_family = "wasm",
        expect(
            dead_code,
            reason = "the browser's ICE agent owns relaying, so only native builds time each stage"
        )
    )]
    pub(crate) timeout: Duration,
}

/// The steps of one attempt, in order. Empty: no P2P attempt; the connection stays on the
/// server relay.
#[derive(Clone, Debug)]
pub(crate) struct P2pPlan {
    pub(crate) steps: Vec<TimedStep>,
    /// Whether this peer held a TURN config when the plan was made, for reporting why a plan
    /// without a Turn step does not try one.
    pub(crate) turn_configured: bool,
    /// How long the PeerRelay stage may take, when the pair may use a volunteer
    /// ([`P2pPlan::with_peer_relay`]); `None` for every other pair.
    #[cfg_attr(
        target_family = "wasm",
        expect(dead_code, reason = "a browser's pairs run no manager")
    )]
    pub(crate) peer_relay: Option<Duration>,
}

impl P2pPlan {
    /// This plan with the stamped PeerRelay path's timeout when the pair takes part in volunteer
    /// relaying (both ends at `PEER_RELAY_SINCE`) and its server permits the path. A pair below
    /// the gate, or whose server stamped no PeerRelay path, keeps exactly the plan it had.
    #[cfg_attr(
        target_family = "wasm",
        expect(dead_code, reason = "a browser's pairs run no manager")
    )]
    pub(crate) fn with_peer_relay(
        mut self,
        stamped: Option<&EffectivePlan>,
        takes_part: bool,
    ) -> Self {
        self.peer_relay = stamped
            .filter(|_| takes_part)
            .and_then(|plan| {
                plan.upgrades()
                    .find(|path| path.kind == PathKind::PeerRelay)
            })
            .map(|path| path.attempt_timeout);
        self
    }

    pub(crate) fn is_server_only(&self) -> bool {
        self.steps.is_empty()
    }

    pub(crate) fn tries(&self, stage: PathStage) -> bool {
        self.steps.iter().any(|s| s.step.stage() == stage)
    }

    pub(crate) fn kind(&self) -> PathPlanKind {
        let stages: Vec<_> = self.steps.iter().map(|s| s.step.stage()).collect();
        match stages.as_slice() {
            [] => PathPlanKind::ServerOnly,
            [PathStage::Direct] => PathPlanKind::DirectOnly,
            [PathStage::Turn] => PathPlanKind::TurnOnly,
            [PathStage::Turn, PathStage::Direct] => PathPlanKind::TurnThenDirect,
            _ => PathPlanKind::DirectThenTurn,
        }
    }

    /// Gives each Turn step the servers of `fresh` when they outlive the step's own. Relay
    /// credentials are short-lived and a connection's plan is made once, at its key exchange, so
    /// an attempt long after it (a re-armed campaign, a retry) would otherwise offer ICE no relay
    /// at all and fail wherever only a relay connects. The steps, and each one's policy, stay as
    /// planned. Returns whether any step took them.
    pub(crate) fn refresh_turn(&mut self, fresh: &TurnRelayConfig) -> bool {
        let mut refreshed = false;
        for timed in &mut self.steps {
            if let PlanStep::Turn(config) = &mut timed.step {
                if outlives(fresh, config) {
                    config.servers = fresh.servers.clone();
                    refreshed = true;
                }
            }
        }
        refreshed
    }
}

/// Whether `fresh` holds a server valid for longer than any of `current`'s: a server without an
/// expiry outlives every one with one, and an empty `fresh` outlives nothing.
pub(crate) fn outlives(fresh: &TurnRelayConfig, current: &TurnRelayConfig) -> bool {
    // (never expires, expiry): `(false, Some(t))` orders by `t`, and below `(true, None)`.
    let last = |config: &TurnRelayConfig| {
        config
            .servers
            .iter()
            .map(|server| (server.expires_at.is_none(), server.expires_at))
            .max()
    };
    match (last(fresh), last(current)) {
        (None, _) => false,
        (Some(_), None) => true,
        (Some(fresh), Some(current)) => fresh > current,
    }
}

fn step(step: PlanStep, timeout: Duration) -> TimedStep {
    TimedStep { step, timeout }
}

/// The plan a peer makes alone, from its own TURN config and the (symmetric) NAT verdict: the
/// behaviour of every peer before path policies, and of every pair without a stamped plan.
pub(crate) fn plan_p2p(direct_impossible: bool, turn: Option<TurnRelayConfig>) -> P2pPlan {
    let turn_configured = turn.is_some();
    let direct = || step(PlanStep::Direct, LEGACY_DIRECT_TIMEOUT);
    let relay = |cfg| step(PlanStep::Turn(cfg), LEGACY_TURN_TIMEOUT);
    let steps = match turn {
        None if direct_impossible => vec![],
        None => vec![direct()],
        Some(cfg) if direct_impossible || cfg.policy == TurnPolicy::RelayOnly => vec![relay(cfg)],
        Some(cfg) => vec![direct(), relay(cfg)],
    };
    P2pPlan {
        steps,
        turn_configured,
        peer_relay: None,
    }
}

/// The plan for an attempt: the stamped plan's paths before the server relay, in order, each
/// with its own timeout, when the server stamped one; otherwise [`plan_p2p`]. A stamped Turn
/// step needs this peer's TURN config, and is skipped without one. A `RelayOnly` config refuses a
/// stamped Direct step: the plan comes from the server, and only this peer's own config says what
/// it reveals. PeerRelay is no campaign step: the link's manager runs it as a stage
/// ([`P2pPlan::with_peer_relay`]).
pub(crate) fn execution_plan(
    stamped: Option<&EffectivePlan>,
    direct_impossible: bool,
    turn: Option<TurnRelayConfig>,
) -> P2pPlan {
    let Some(stamped) = stamped else {
        return plan_p2p(direct_impossible, turn);
    };
    let relay_only = turn
        .as_ref()
        .is_some_and(|cfg| cfg.policy == TurnPolicy::RelayOnly);
    let steps = stamped
        .upgrades()
        .filter_map(|path| match path.kind {
            PathKind::Direct if relay_only => None,
            PathKind::Direct => Some(step(PlanStep::Direct, path.attempt_timeout)),
            PathKind::Turn => turn
                .clone()
                .map(|cfg| step(PlanStep::Turn(cfg), path.attempt_timeout)),
            PathKind::PeerRelay | PathKind::ServerRelay => None,
        })
        .collect();
    P2pPlan {
        steps,
        turn_configured: turn.is_some(),
        peer_relay: None,
    }
}

#[cfg(test)]
#[path = "p2p_plan_tests.rs"]
mod tests;
