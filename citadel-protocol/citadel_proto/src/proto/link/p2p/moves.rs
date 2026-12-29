//! Sideways moves of a managed pair's live route between Direct and TURN, and between TURN and a
//! route through a volunteer, both ways (topology P3b, VOLUNTEER-RELAY.md §2.7), carried out for
//! the selection driver (`peer::p2p_select_driver`): a failed or drained path, a sustained floor
//! breach, a volunteer measurably better than TURN, or a pin.
//!
//! Make-before-break, on both ends together:
//! 1. Either end's driver asks ([`MoveSlot::ask`]); both ends wait in one `net_select` on
//!    [`PATH_MOVE`], so the ask wakes both.
//! 2. Each end names where it asked to go and where its route is ([`Terms`]). Both compute the
//!    same move ([`agree`]): none unless both are on the same P2P path; the leading end's ask
//!    wins a crossing.
//! 3. Both start the stage together and open the new route, its QUIC connection bound to the
//!    pair's session (`quic_binding`), while traffic stays on the old one.
//! 4. Each end puts the new route in the old one's place ([`Attach::Move`]): every message the
//!    peer has not acknowledged is sent again on it, so no reliable message is lost. A media
//!    call follows the route's new UDP channel (`PeerChannel::take_restored_udp`), a brief glitch
//!    rather than an end.
//! 5. Each end tells the other whether it moved. Both moved: the old route is stopped, or kept
//!    warm, carrying nothing, while a call holds the connection (`keep::keeps_warm`; a TURN route
//!    by `PathSwitchConfig::relay_keepalive_until_call_end`), ready to replace the new route at
//!    once should it be lost (`link::p2p::standby`). Only one moved: both cut their route and the
//!    link manager heals the pair from the server relay, as after any loss.
//!
//! Only a pair whose two ends agreed a stage order at their key exchange runs this (both at or
//! after `PATH_MOVES_SINCE`, both stages signed): both ends then know the other takes part.

use std::sync::Arc;

use citadel_crypt::ratchets::Ratchet;
use citadel_io::time::Instant;
use citadel_link::{PathStage, RouteId, TimedStage};
use citadel_types::proto::timing::P2P_STAGE_TIMEOUT;
use citadel_types::proto::UdpMode;

use super::attach::{attach_p2p_stream, Attach};
use super::establisher::P2pEstablisher;
use super::wrap::wrap_p2p_stream;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::peer::coordination::{PATH_MOVE, PATH_MOVE_STEP};
use crate::proto::peer::p2p_conn_handler::{next_route_id, DirectP2PRemote};
use crate::proto::peer::p2p_path::P2pPath;
use crate::proto::peer::pair_role;
use crate::proto::peer::route_move;
use crate::proto::peer::turn_pace::{OPENING, RECOVERING};
use crate::proto::session::CitadelSession;

#[path = "moves_keep.rs"]
mod keep;
#[path = "moves_spare.rs"]
mod spare;
#[path = "moves_agree.rs"]
mod terms;

pub(crate) use terms::{agree, Leg, Terms};
use terms::{from_path, left_behind, nothing_carries};

/// The settings a pair's moves run with, fixed for its connection.
pub(crate) struct MoveSettings {
    pub(crate) udp_mode: UdpMode,
    pub(crate) keep_relay_for_calls: bool,
    /// Both ends replace a dead TURN route by another (`TURN_RENEWAL_SINCE`).
    pub(crate) renews_turn: bool,
}

/// Carries every move of the pair's route until the connection ends. Never returns: a failed
/// endpoint ends the connection, and this with it.
pub(crate) async fn carry_moves<R: Ratchet, T: PlatformOps>(
    establisher: Arc<P2pEstablisher<R, T>>,
    settings: MoveSettings,
) -> std::convert::Infallible {
    let ctx = &establisher.ctx;
    let cell = ctx.cell.clone();
    cell.move_slot().enable_moves();
    if settings.renews_turn {
        cell.move_slot().dead.both_ends_renew();
    }
    let leads = pair_role::leads(ctx.local_cid, ctx.peer_cid);
    let (waits, steps) = (ctx.app.on(PATH_MOVE), ctx.app.on(PATH_MOVE_STEP));
    let moving = async {
        loop {
            if let Err(err) = waits.net_select(cell.move_slot().asked()).await {
                log::warn!(target: "citadel", "Route moves can no longer be shared with peer {}: {err}", ctx.peer_cid);
                return;
            }
            let (slot, on) = (cell.move_slot(), cell.get());
            let dead = slot.dead.take(cell.route_epoch());
            // Only a dead route is left for another on the path it is on.
            let to = slot.take_ask().filter(|to| dead || *to != on);
            let spare = slot.take_spare_ask().then_some(Leg::Spare);
            let mine = Terms {
                to: to.map(Leg::of).or(spare),
                on: Leg::of(on),
            };
            let Ok(theirs) = steps.sync_exchange_payload(mine).await else {
                return;
            };
            if spare::agree_spare(mine, theirs, settings.renews_turn) {
                let kept = spare::open(&establisher, &settings).await;
                match steps.sync_exchange_payload(kept).await {
                    Ok(true) => {}
                    Ok(false) => spare::stop(ctx),
                    Err(_) => return,
                }
                continue;
            }
            let stage = agree(mine, theirs, leads, settings.renews_turn);
            if stage.is_none() && left_behind(mine, theirs, dead) {
                log::info!(target: "citadel", "Peer {} left the {on:?} route that no longer answers here ({theirs:?}); ending it", ctx.peer_cid);
                spare::stop(ctx);
                keep::cut(ctx);
                continue;
            }
            let Some(stage) = stage else {
                log::info!(target: "citadel", "No move for the route to peer {}: {mine:?} / {theirs:?}", ctx.peer_cid);
                continue;
            };
            if steps.sync().await.is_err() {
                return;
            }
            let _replacing = (stage == PathStage::Turn).then(|| slot.dead.replacing());
            let left = move_once(&establisher, stage, mine.on, &settings, dead).await;
            let moved = left.is_some();
            let Ok(peer_moved) = steps.sync_exchange_payload(moved).await else {
                return;
            };
            if let Some(to) = keep::stage_path(stage) {
                cell.move_slot().move_ended(to, moved && peer_moved);
            }
            // A route that is dead, or was replaced on its own path, is no standby.
            let spare = !dead && keep::stage_path(stage) != Some(on);
            settle(
                &establisher,
                left,
                moved,
                peer_moved,
                mine.on,
                spare.then_some(&settings),
            );
            if nothing_carries(mine, theirs, moved, peer_moved) {
                keep::cut(ctx);
            }
            if dead && !moved && !peer_moved && on == P2pPath::Turn {
                super::leaving::start_over(&cell).await;
            }
            if moved && peer_moved {
                keep::drop_standby_on(ctx, stage);
            }
        }
    };
    citadel_io::tokio::select! {
        _ = moving => {}
        _ = spare::ask_for_calls(ctx, &settings) => {}
        _ = keep::release_when_idle(establisher.ctx.clone()) => {}
    }
    std::future::pending().await
}

/// Opens `stage` and moves the route onto it; the route it left, when it moved.
async fn move_once<R: Ratchet, T: PlatformOps>(
    establisher: &P2pEstablisher<R, T>,
    stage: PathStage,
    from: Leg,
    settings: &MoveSettings,
    dead: bool,
) -> Option<DirectP2PRemote> {
    let pace = if dead { RECOVERING } else { OPENING };
    let ctx = &establisher.ctx;
    let from_route = keep::current_route(ctx)?;
    let timed = TimedStage {
        stage,
        timeout: P2P_STAGE_TIMEOUT,
    };
    let opened = citadel_io::tokio::select! {
        opened = establisher.open_stage(timed, Instant::now(), pace) => opened,
        _ = keep::either_leaves(&ctx.app, ctx.cell.clone(), from), if settings.renews_turn => {
            log::info!(target: "citadel", "A route of the pair with {} ended during a move; abandoned", ctx.peer_cid);
            return None;
        }
        _ = keep::leaves(ctx.cell.clone(), from), if !settings.renews_turn => {
            log::info!(target: "citadel", "The route to peer {} left {from:?} during a move; abandoned", ctx.peer_cid);
            return None;
        }
        // A direct route waits when the relayed one it would relieve has to be replaced first.
        _ = ctx.cell.move_slot().dead.is_found(ctx.cell.route_epoch()), if stage == PathStage::Direct => {
            log::info!(target: "citadel", "The route to peer {} died during a move; abandoned", ctx.peer_cid);
            return None;
        }
    };
    let opened = match opened {
        Ok(opened) => opened,
        Err(failure) => {
            log::info!(target: "citadel", "Moving the route to peer {} to {stage:?} failed: {failure:?}", ctx.peer_cid);
            return None;
        }
    };
    let session = CitadelSession::upgrade_weak(&ctx.session)?;
    let route_id = RouteId(next_route_id());
    let (stream, facts) = opened.into_facts(route_id, ctx, settings.udp_mode)?;
    let kernel_tx = session.kernel_tx.clone();
    let wrapped =
        wrap_p2p_stream(stream, ctx.session_cid.clone(), session, kernel_tx, facts).ok()?;
    match attach_p2p_stream(wrapped, Attach::Move { from_route }) {
        Ok(left) => left,
        Err(err) => {
            log::info!(target: "citadel", "The moved route to peer {} could not attach: {err}", ctx.peer_cid);
            None
        }
    }
}

/// What follows the two ends' outcomes (step 5 of the module docs).
fn settle<R: Ratchet, T: PlatformOps>(
    establisher: &P2pEstablisher<R, T>,
    left: Option<DirectP2PRemote>,
    moved: bool,
    peer_moved: bool,
    from: Leg,
    keep_as: Option<&MoveSettings>,
) {
    let ctx = &establisher.ctx;
    if moved != peer_moved {
        log::warn!(target: "citadel", "Only one end of the pair with {} moved its route; both fall back and heal", ctx.peer_cid);
        if let Some(left) = left {
            route_move::stop(left);
        }
        keep::cut(ctx);
        return;
    }
    let Some(left) = left else {
        return;
    };
    let drained = from_path(from).is_some_and(|p| ctx.cell.move_slot().draining(p).is_some());
    let held = ctx.cell.release_slot().is_held();
    let keeps = |s: &MoveSettings| keep::keeps_warm(from, held, s.keep_relay_for_calls, drained);
    match keep_as.is_some_and(keeps) {
        true => keep::keep_warm(ctx, left),
        false => route_move::stop(left),
    }
}

#[cfg(test)]
#[path = "moves_tests.rs"]
mod tests;
