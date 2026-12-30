//! A spare for the route under a call: a relayed one both ends reach over TCP or TLS, open and
//! carrying nothing but keep-alives. When a network stops passing UDP at an address that stays,
//! as when a firewall begins to block it, the call goes on over the spare at once
//! (`follow`, `standby`) instead of waiting for a relay to be found.
//!
//! Either end asks, by naming [`Leg::Spare`] in a move's terms, when the way it sends under a
//! call is UDP and nothing is kept warm beside it. Both then open the spare as a move opens its
//! new route, and keep it where a move would have left the old one: it is measured, drained,
//! released with the call and promoted as that one is. Only pairs that replace a dead relay
//! route (`TURN_RENEWAL_SINCE`) name it, and only nodes that keep their relay for calls ask.

use std::time::SystemTime;

use citadel_crypt::ratchets::Ratchet;
use citadel_io::time::{Duration, Instant};
use citadel_link::{PathStage, RouteId, TimedStage};
use citadel_types::proto::timing::P2P_STAGE_TIMEOUT;
use citadel_wire::udp_traversal::turn_relay::TurnTransport;

use super::{keep, Leg, MoveSettings, Relays, Terms};
use crate::proto::link::p2p::attach::{attach_p2p_stream, Attach};
use crate::proto::link::p2p::context::P2pLinkContext;
use crate::proto::link::p2p::direct::Families;
use crate::proto::link::p2p::establisher::P2pEstablisher;
use crate::proto::link::p2p::wrap::wrap_p2p_stream;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::peer::p2p_conn_handler::next_route_id;
use crate::proto::peer::p2p_path::{P2pPath, P2pPathCell};
use crate::proto::peer::p2p_plan_refresh::stage_turn;
use crate::proto::peer::route_move;
use crate::proto::peer::turn_pace::WITHOUT_UDP;
use crate::proto::session::CitadelSession;

/// How often a call's route is looked at for having a spare.
const LOOK_EVERY: Duration = Duration::from_secs(2);
/// How long after an attempt the next may be made, and how many may keep none in one call: where
/// the relays cannot be reached over TCP they are not asked for again and again.
const RETRY_AFTER: Duration = Duration::from_secs(30);
const ATTEMPTS: u32 = 3;

/// The attempts of the call now running.
#[derive(Default)]
struct Attempts {
    fruitless: u32,
    last: Option<Instant>,
}

impl Attempts {
    /// Whether another may be made at `now`. A kept spare, or the call's end, starts them anew.
    fn may_try(&mut self, now: Instant, in_call: bool, kept: bool) -> bool {
        if kept || !in_call {
            self.fruitless = 0;
        }
        let rested = self.last.is_none_or(|last| now >= last + RETRY_AFTER);
        in_call && !kept && rested && self.fruitless < ATTEMPTS
    }

    fn made(&mut self, now: Instant) {
        self.fruitless += 1;
        self.last = Some(now);
    }
}

/// Whether both ends open a spare: one asks for it, neither asks to move, and both are on one
/// peer route. The same on both ends.
pub(super) fn agree_spare(mine: Terms, theirs: Terms, renews: bool) -> bool {
    let asks = [mine.to, theirs.to];
    renews
        && mine.on == theirs.on
        && matches!(mine.on, Leg::Direct | Leg::Turn)
        && asks.contains(&Some(Leg::Spare))
        && asks.iter().all(yields_to_a_spare)
}

/// A move onto IPv6 is only for the better, and a hold on IPv6 asks for no move: a call's spare
/// goes first.
fn yields_to_a_spare(ask: &Option<Leg>) -> bool {
    matches!(
        ask,
        None | Some(Leg::Spare | Leg::DirectIpv6 | Leg::HoldsIpv6)
    )
}

/// Whether what this end sends over `path` would be lost where UDP is blocked. `transport` is how
/// this end reaches a relay of its own; with none, it sends UDP to its peer's.
fn sends_udp(path: P2pPath, transport: Option<TurnTransport>) -> bool {
    match path {
        P2pPath::Direct => true,
        P2pPath::Turn => !matches!(transport, Some(TurnTransport::Tcp | TurnTransport::Tls)),
        P2pPath::PeerRelay | P2pPath::ServerRelay => false,
    }
}

/// Whether the route `cell` is on should have a spare now.
fn wants_spare(cell: &P2pPathCell) -> bool {
    keep::still_wanted(cell)
        && cell.warm_standby().is_none()
        && sends_udp(cell.get(), cell.relay_transport())
}

/// Whether the pair's relays can be reached over TCP or TLS at all.
fn has_stream_relay<R: Ratchet, T: PlatformOps>(ctx: &P2pLinkContext<R, T>) -> bool {
    CitadelSession::upgrade_weak(&ctx.session)
        .and_then(|session| stage_turn(&session, ctx.peer_cid, ctx.turn.as_ref()))
        .is_some_and(|config| {
            let mut servers = config.usable_servers(SystemTime::now());
            servers.any(|server| server.url.transport != TurnTransport::Udp)
        })
}

/// Asks for a spare whenever a call's route should have one. Runs as long as the connection.
pub(super) async fn ask_for_calls<R: Ratchet, T: PlatformOps>(
    ctx: &P2pLinkContext<R, T>,
    settings: &MoveSettings,
) {
    if settings.renews_turn && settings.keep_relay_for_calls {
        let (cell, mut attempts) = (&ctx.cell, Attempts::default());
        loop {
            let kept = cell.warm_standby().is_some();
            if attempts.may_try(Instant::now(), keep::still_wanted(cell), kept)
                && wants_spare(cell)
                && has_stream_relay(ctx)
            {
                attempts.made(Instant::now());
                cell.move_slot().ask_spare();
            }
            citadel_io::time::sleep(LOOK_EVERY).await;
        }
    }
    std::future::pending().await
}

/// Opens a spare beside the route the connection is on and keeps it warm; whether one is kept.
pub(super) async fn open<R: Ratchet, T: PlatformOps>(
    establisher: &P2pEstablisher<R, T>,
    settings: &MoveSettings,
) -> bool {
    let ctx = &establisher.ctx;
    let stage = TimedStage {
        stage: PathStage::Turn,
        timeout: P2P_STAGE_TIMEOUT,
    };
    let opened = match establisher
        .open_stage(
            stage,
            Instant::now(),
            Some(Families::Both),
            Relays::Any,
            WITHOUT_UDP,
        )
        .await
    {
        Ok(opened) => opened,
        Err(failure) => {
            log::info!(target: "citadel", "No spare route to peer {} opened: {failure:?}", ctx.peer_cid);
            return false;
        }
    };
    let Some(session) = CitadelSession::upgrade_weak(&ctx.session) else {
        return false;
    };
    let route_id = RouteId(next_route_id());
    let Some((stream, facts)) = opened.into_facts(route_id, ctx, settings.udp_mode) else {
        return false;
    };
    let kernel_tx = session.kernel_tx.clone();
    let kept = wrap_p2p_stream(stream, ctx.session_cid.clone(), session, kernel_tx, facts)
        .and_then(|wrapped| attach_p2p_stream(wrapped, Attach::Spare));
    match kept {
        Ok(_) => true,
        Err(err) => {
            log::info!(target: "citadel", "The spare route to peer {} could not be kept: {err}", ctx.peer_cid);
            false
        }
    }
}

/// Stops a spare only this end kept: a route its peer would not go on over is none.
pub(super) fn stop<R: Ratchet, T: PlatformOps>(ctx: &P2pLinkContext<R, T>) {
    let kept = CitadelSession::upgrade_weak(&ctx.session).and_then(|session| {
        inner_mut_state!(session.state_container).take_warm_standby(ctx.peer_cid)
    });
    if let Some(route) = kept {
        route_move::stop(route);
    }
}

#[cfg(test)]
#[path = "moves_spare_tests.rs"]
mod tests;
