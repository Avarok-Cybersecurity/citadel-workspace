//! What a move reads from and does to the connection around it: the route it starts from,
//! whether the route leaves that path mid-move, the cut both ends make when only one moved, and
//! the warm TURN route kept while a call lasts.

use std::sync::Arc;
use std::time::Duration;

use citadel_crypt::ratchets::Ratchet;
use citadel_io::Mutex;

use super::Leg;
use crate::proto::link::p2p::context::P2pLinkContext;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::peer::p2p_conn_handler::DirectP2PRemote;
use crate::proto::peer::p2p_path::{P2pPath, P2pPathCell};
use crate::proto::peer::route_move;
use crate::proto::session::CitadelSession;

/// How often the warm TURN route is looked at: a call's end is noticed within this.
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

/// Moves the connection off its P2P route onto the server relay, as a lost route does.
pub(super) fn cut<R: Ratchet, T: PlatformOps>(ctx: &P2pLinkContext<R, T>) {
    if let Some(session) = CitadelSession::upgrade_weak(&ctx.session) {
        let _ = inner_mut_state!(session.state_container).cut_direct_route(ctx.peer_cid);
    }
}

/// Whether a warm TURN route is still wanted: a call holds the connection, which is on a
/// direct route.
pub(crate) fn still_wanted(cell: &P2pPathCell) -> bool {
    let status = cell.status();
    !status.closed && status.path == P2pPath::Direct && cell.release_slot().is_held()
}

/// Stops the warm TURN route once it is no longer wanted. Runs as long as the connection.
pub(super) async fn release_when_idle(
    cell: P2pPathCell,
    standby: Arc<Mutex<Option<DirectP2PRemote>>>,
) {
    loop {
        citadel_io::time::sleep(KEEP_CHECK).await;
        if still_wanted(&cell) {
            continue;
        }
        if let Some(route) = standby.lock().take() {
            log::info!(target: "citadel", "Releasing the warm TURN route: the call ended or the direct route left");
            route_move::stop(route);
        }
        if cell.is_closed() {
            return;
        }
    }
}
