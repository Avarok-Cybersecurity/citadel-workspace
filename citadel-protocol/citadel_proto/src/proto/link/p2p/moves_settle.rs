//! What a move leaves behind: the old route kept warm or stopped, or both ends cut when only one
//! of them moved.
use citadel_crypt::ratchets::Ratchet;

use super::agreement::from_path;
use super::{keep, Leg, MoveSettings};
use crate::proto::link::p2p::establisher::P2pEstablisher;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::peer::p2p_conn_handler::DirectP2PRemote;
use crate::proto::peer::route_move;

/// What follows the two ends' outcomes (step 5 of `moves`).
pub(super) fn settle<R: Ratchet, T: PlatformOps>(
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
