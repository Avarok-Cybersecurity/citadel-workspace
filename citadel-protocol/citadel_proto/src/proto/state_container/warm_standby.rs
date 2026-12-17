//! The warm standby route of a peer connection (topology P3c) on the state container: kept,
//! released, forgotten when it ends, and promoted when the connection's current route is lost.
//!
//! Promotion is the reverse of a move's make-before-break, done by each end alone: the standby
//! is already open, bound to the pair's session and carrying the peer's keep-alives, so it takes
//! the lost route's place in one step. Every message the peer had not acknowledged is sent again
//! on it, and the caller restarts its datagram channel (`link::p2p::standby::Promoted`). No
//! exchange with the peer is needed: the peer's end of the standby is still reading, so what is
//! sent arrives, and the peer, losing the same route, promotes its own end.

use super::includes::*;
use super::virtual_connections::resealer;
use crate::proto::link::p2p::standby::Promoted;
use crate::proto::peer::route_move;

/// Whether a standby can replace a lost route: its connection open, and not drained.
pub(crate) fn promotable(alive: bool, drained: bool) -> bool {
    alive && !drained
}

impl<R: Ratchet> StateContainerInner<R> {
    /// Keeps `route` warm for `peer_cid`'s connection, stopping any standby it replaces. A route
    /// that cannot be revived, or a connection that is gone, is stopped instead.
    pub(crate) fn keep_warm(&mut self, peer_cid: u64, route: DirectP2PRemote) -> Option<u64> {
        let Some(endpoint) = self.get_endpoint_container_mut(peer_cid).ok() else {
            route_move::stop(route);
            return None;
        };
        let Some(revival) = route.revival.as_ref() else {
            route_move::stop(route);
            return None;
        };
        let (leg, relay) = (revival.leg(), revival.quality.relay.relay.clone());
        let conn = revival.quic.clone();
        if let Some(previous) = endpoint.warm_standby.replace(route) {
            route_move::stop(previous);
        }
        let cell = endpoint.p2p_path.clone();
        let epoch = cell.standby_slot().kept(leg, relay);
        crate::proto::link::p2p::standby::measure(cell, conn, epoch);
        Some(epoch)
    }

    /// Takes the standby out, for its caller to stop.
    pub(crate) fn take_warm_standby(&mut self, peer_cid: u64) -> Option<DirectP2PRemote> {
        let endpoint = self.get_endpoint_container_mut(peer_cid).ok()?;
        let standby = endpoint.warm_standby.take()?;
        endpoint.p2p_path.standby_slot().cleared();
        Some(standby)
    }

    /// The route `route_id` ended: forgets it if it was the standby. `true` when it was.
    pub(crate) fn forget_standby(&mut self, peer_cid: u64, route_id: u64) -> bool {
        let Ok(endpoint) = self.get_endpoint_container_mut(peer_cid) else {
            return false;
        };
        let was = endpoint
            .warm_standby
            .as_ref()
            .is_some_and(|standby| standby.route_id == route_id);
        if was {
            drop(endpoint.warm_standby.take());
            endpoint.p2p_path.standby_slot().cleared();
            log::info!(target: "citadel", "The warm standby route to peer {peer_cid} ended");
        }
        was
    }

    /// The route `route_id` to `peer_cid` was lost: when it is the connection's current route,
    /// the connection is live and a promotable standby is kept, the standby takes its place and
    /// is returned for the caller to restart. `None` leaves the loss to the server relay.
    pub(crate) fn promote_warm_standby(
        &mut self,
        peer_cid: u64,
        route_id: u64,
    ) -> Option<Promoted> {
        let time_tracker = self.time_tracker;
        let vconn = self.active_virtual_connections.get_mut(&peer_cid)?;
        if !vconn.is_active.load(Ordering::SeqCst) {
            return None;
        }
        let endpoint = vconn.endpoint_container.as_mut()?;
        let current = endpoint.direct_p2p_remote.as_ref().map(|r| r.route_id);
        if current != Some(route_id) {
            return None;
        }
        let standby = endpoint.warm_standby.take()?;
        let cell = endpoint.p2p_path.clone();
        let drained = cell.standby_slot().drained().is_some();
        cell.standby_slot().cleared();
        // Cloned, not taken: the promoted route can wait as a standby again.
        let revival = standby
            .revival
            .as_deref()
            .filter(|revival| promotable(revival.alive(), drained))
            .cloned()
            .map(Box::new);
        let Some(revival) = revival else {
            log::info!(target: "citadel", "The warm standby route to peer {peer_cid} cannot replace its lost route (closed or drained)");
            route_move::stop(standby);
            return None;
        };
        if let Some(udp) = endpoint.to_unordered_local_channel.take() {
            let _ = udp.stopper_tx.send(());
        }
        let reseal = resealer(endpoint.ratchet_manager.get_ratchet(None), time_tracker);
        let lost = route_move::move_onto(
            &mut endpoint.direct_p2p_remote,
            standby,
            route_id,
            peer_cid,
            &mut endpoint.direct_journal.lock(),
            reseal,
        )
        .ok()?;
        // Its handler is already on its way out: this is that handler.
        drop(lost);
        vconn.sender = endpoint
            .direct_p2p_remote
            .as_ref()
            .map(|remote| (None, remote.p2p_primary_stream.clone()));
        cell.set_attached(revival.route, revival.quality.clone());
        log::warn!(target: "citadel", "Route to peer {peer_cid} lost; promoted its warm {:?} standby in its place", revival.leg());
        Some(Promoted { revival, cell })
    }
}

#[cfg(test)]
#[path = "warm_standby_tests.rs"]
mod tests;
