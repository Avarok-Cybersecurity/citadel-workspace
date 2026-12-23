//! The stage order of each attempt of a managed pair (topology P3b).
//!
//! A pair whose two ends agreed an order at their key exchange (`peer::kex_order`) runs each
//! attempt in the order of the traffic class it is for: media's (relay-first by the owner's
//! ranking) when either end's attempt is for a call, messaging's (Direct first) otherwise. Every
//! attempt of such a pair, its first included, meets the peer on [`RETRY_RENDEZVOUS`], where the
//! two ends exchange whether their attempt is for a call; both then hold the same two values and
//! run the same order. A pair without an agreed order meets as before (a later attempt with a
//! bare sync, the first not at all: its meeting was the key exchange) and keeps the plan's order.
//!
//! An attempt is for a call when a call holds the route (`PathControl::hold`), when the upgrade
//! that woke it was asked for media (`PathControl::upgrade_for`), or, for the first, when the
//! connection was made for a call (`peer::connect_intent`).

use citadel_link::{PathPlan, PathStage, StageFailure, TimedStage};
use citadel_types::proto::timing::P2P_STAGE_TIMEOUT;
use citadel_types::proto::{StageOrder, StageOrders, TrafficClass};
use netbeam::sync::network_endpoint::NetworkEndpoint;

use crate::proto::peer::coordination::RETRY_RENDEZVOUS;
use crate::proto::peer::p2p_path::P2pPathCell;
use crate::proto::peer::p2p_plan::{P2pPlan, PlanStep};

/// The campaign's plan as the core names it, the server relay last: it carries the pair whenever
/// no route does, so its stage opens at once. A pair that may use a volunteer tries the route it
/// holds through one just before the relay (`volunteer_stage` keeps that stage only when wanted).
pub(crate) fn link_plan(plan: &P2pPlan, direct_impossible: bool) -> PathPlan {
    let timed = |stage, timeout| TimedStage { stage, timeout };
    let mut stages: Vec<_> = plan
        .steps
        .iter()
        .map(|step| match step.step {
            PlanStep::Direct => timed(PathStage::Direct, step.timeout),
            PlanStep::Turn(_) => timed(PathStage::Turn, step.timeout),
        })
        .collect();
    stages.extend(plan.peer_relay.map(|t| timed(PathStage::PeerRelay, t)));
    stages.push(timed(PathStage::Relay, P2P_STAGE_TIMEOUT));
    PathPlan {
        stages,
        turn_configured: plan.turn_configured,
        direct_impossible,
    }
}

/// `plan` with its PeerRelay stage only while this end's selection wants the route it holds
/// through a volunteer. Every other attempt is exactly the attempt it was before volunteers.
pub(crate) fn volunteer_stage(mut plan: PathPlan, wanted: bool) -> PathPlan {
    if !wanted {
        plan.stages.retain(|s| s.stage != PathStage::PeerRelay);
    }
    plan
}

/// `plan` with its P2P stages in `order`; every other stage (the server relay) keeps its place
/// after them.
pub(crate) fn ordered(plan: &PathPlan, order: StageOrder) -> PathPlan {
    let place = |stage: PathStage| match (stage, order) {
        (PathStage::Direct, StageOrder::DirectFirst)
        | (PathStage::Turn, StageOrder::RelayFirst) => 0,
        (PathStage::Direct | PathStage::Turn, _) => 1,
        _ => 2,
    };
    let mut plan = plan.clone();
    plan.stages.sort_by_key(|s| place(s.stage));
    plan
}

/// The plan of an attempt: `plan` in the order of the class the attempt is for, when the pair
/// agreed `orders`; `plan` as it is otherwise.
pub(crate) fn for_attempt(plan: &PathPlan, orders: Option<StageOrders>, media: bool) -> PathPlan {
    let traffic = match media {
        true => TrafficClass::Unreliable,
        false => TrafficClass::Reliable,
    };
    match orders {
        Some(orders) => ordered(plan, orders.of(traffic)),
        None => plan.clone(),
    }
}

/// Whether this end's next attempt is for a call; takes a pending media upgrade.
fn media_attempt(cell: &P2pPathCell) -> bool {
    let asked = cell.move_slot().take_media_attempt();
    asked || cell.release_slot().is_held()
}

/// The plan of the first attempt (`first`) or a later one, meeting the peer as the module docs
/// say.
pub(crate) async fn rendezvous(
    app: &NetworkEndpoint,
    cell: &P2pPathCell,
    plan: &PathPlan,
    first: bool,
) -> Result<PathPlan, StageFailure> {
    let orders = cell.stage_orders();
    let plan = &volunteer_stage(plan.clone(), cell.volunteer_slot().takes_stage());
    let app = app.on(RETRY_RENDEZVOUS);
    let media = match orders {
        None if first => return Ok(plan.clone()),
        None => app.sync().await.map(|_| false),
        Some(_) => {
            let mine = media_attempt(cell);
            app.sync_exchange_payload(mine)
                .await
                .map(|theirs| mine || theirs)
        }
    };
    let media = media.map_err(|_| StageFailure::Signalling)?;
    Ok(for_attempt(plan, orders, media))
}

#[cfg(test)]
#[path = "order_tests.rs"]
mod tests;
