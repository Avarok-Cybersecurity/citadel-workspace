//! What a move reads from and does to the connection around it: the route it starts from,
//! whether the route leaves that path mid-move, the cut both ends make when only one moved, and
//! the warm standby kept while a call lasts.

use std::sync::Arc;
use std::time::Duration;

use citadel_crypt::ratchets::Ratchet;
use netbeam::sync::network_endpoint::NetworkEndpoint;

use super::Leg;
use crate::proto::link::p2p::context::P2pLinkContext;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::peer::coordination::PATH_MOVE_LEFT;
use crate::proto::peer::p2p_conn_handler::DirectP2PRemote;
use crate::proto::peer::p2p_path::P2pPathCell;
use crate::proto::peer::route_move;
use crate::proto::session::CitadelSession;

/// How often the warm standby is looked at: a call's end is noticed within this.
pub(crate) const KEEP_CHECK: Duration = Duration::from_secs(2);

/// The id of the connection's current P2P route, if it has one.
pub(super) fn current_route<R: Ratchet, T: PlatformOps>(ctx: &P2pLinkContext<R, T>) -> Option<u64> {
    let session = CitadelSession::upgrade_weak(&ctx.session)?;
    let state_container = inner_state!(session.state_container);
    state_container
        .active_virtual_connections
        .get(&ctx.peer_cid)?
        .endpoint_container
        .as_ref()?
        .direct_p2p_remote
        .as_ref()
        .map(|remote| remote.route_id)
}

/// Resolves once the route is no longer on `from` (lost, released or closed).
pub(super) async fn leaves(cell: P2pPathCell, from: Leg) {
    let mut paths = cell.subscribe();
    let _ = paths
        .wait_for(|s| s.closed || Leg::of(s.path) != from)
        .await;
}

/// Resolves once either end's route is no longer where it stood, `from` at this one: the stage
/// needs both ends, so neither waits in it for one that is gone.
pub(super) async fn either_leaves(app: &NetworkEndpoint, cell: P2pPathCell, from: Leg) {
    if let Err(err) = app.on(PATH_MOVE_LEFT).net_select(leaves(cell, from)).await {
        log::warn!(target: "citadel", "The end of a move can no longer be shared with the peer: {err}");
        std::future::pending().await
    }
}

/// Moves the connection off its P2P route onto the server relay, as a lost route does.
pub(super) fn cut<R: Ratchet, T: PlatformOps>(ctx: &P2pLinkContext<R, T>) {
    if let Some(session) = CitadelSession::upgrade_weak(&ctx.session) {
        let _ = inner_mut_state!(session.state_container).cut_direct_route(ctx.peer_cid);
    }
}

/// Whether the route a move left is kept warm, carrying nothing: only while a call holds the
/// connection, and never a drained one. A TURN route is kept when the node keeps its relay for
/// calls (owner decision 3); a direct route, which costs no relay, always is; a volunteer's
/// never, since it holds another member's capacity. A lost route is then replaced by it at once
/// (`link::p2p::standby`).
pub(crate) fn keeps_warm(
    from: Leg,
    call_held: bool,
    keep_relay_for_calls: bool,
    drained: bool,
) -> bool {
    let kind = match from {
        Leg::Turn => keep_relay_for_calls,
        Leg::Direct | Leg::DirectIpv6 | Leg::DirectIpv4 => true,
        Leg::ServerRelay | Leg::PeerRelay | Leg::Spare | Leg::HoldsIpv6 | Leg::TurnOurs => false,
    };
    call_held && !drained && kind
}

/// Keeps `route` as the connection's warm standby; stopped when the session is gone.
pub(super) fn keep_warm<R: Ratchet, T: PlatformOps>(
    ctx: &P2pLinkContext<R, T>,
    route: DirectP2PRemote,
) {
    let Some(session) = CitadelSession::upgrade_weak(&ctx.session) else {
        route_move::stop(route);
        return;
    };
    let kept = inner_mut_state!(session.state_container).keep_warm(ctx.peer_cid, route);
    if kept.is_some() {
        log::info!(target: "citadel", "Keeping the route a move left warm for peer {} until the call ends", ctx.peer_cid);
    }
}

/// After both ends moved onto `stage`, stops a warm standby on that same path: the new route
/// replaced it (a call that left TURN for a volunteer kept TURN warm, then moved back to TURN).
pub(super) fn drop_standby_on<R: Ratchet, T: PlatformOps>(
    ctx: &P2pLinkContext<R, T>,
    stage: citadel_link::PathStage,
) {
    if ctx.cell.standby_slot().leg() != stage_path(stage) {
        return;
    }
    let taken = CitadelSession::upgrade_weak(&ctx.session).and_then(|session| {
        inner_mut_state!(session.state_container).take_warm_standby(ctx.peer_cid)
    });
    if let Some(route) = taken {
        log::info!(target: "citadel", "Releasing the warm standby to peer {}: the move opened a new route on its path", ctx.peer_cid);
        route_move::stop(route);
    }
}

/// The path a sideways move's stage puts the route on.
pub(crate) fn stage_path(
    stage: citadel_link::PathStage,
) -> Option<crate::proto::peer::p2p_path::P2pPath> {
    use crate::proto::peer::p2p_path::P2pPath;
    use citadel_link::PathStage;
    match stage {
        PathStage::Direct => Some(P2pPath::Direct),
        PathStage::Turn => Some(P2pPath::Turn),
        PathStage::PeerRelay => Some(P2pPath::PeerRelay),
        _ => None,
    }
}

/// Whether a warm standby is still wanted: a call holds the live connection, it is on a P2P
/// route, and the standby is not drained.
pub(crate) fn still_wanted(cell: &P2pPathCell) -> bool {
    let status = cell.status();
    !status.closed
        && status.is_p2p()
        && cell.release_slot().is_held()
        && cell.standby_slot().drained().is_none()
}

/// Stops the warm standby once it is no longer wanted. Runs as long as the connection.
pub(super) async fn release_when_idle<R: Ratchet, T: PlatformOps>(ctx: Arc<P2pLinkContext<R, T>>) {
    let cell = ctx.cell.clone();
    loop {
        citadel_io::time::sleep(KEEP_CHECK).await;
        if still_wanted(&cell) {
            continue;
        }
        let taken = CitadelSession::upgrade_weak(&ctx.session).and_then(|session| {
            inner_mut_state!(session.state_container).take_warm_standby(ctx.peer_cid)
        });
        if let Some(route) = taken {
            log::info!(target: "citadel", "Releasing the warm standby route to peer {}: the call ended, the route left, or its relay is drained", ctx.peer_cid);
            route_move::stop(route);
        }
        if cell.is_closed() {
            return;
        }
    }
}
