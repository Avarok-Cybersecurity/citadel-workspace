//! A warm standby whose route never stopped (topology P3c over WebRTC): a relay-only route a
//! pair opened beside its direct one and proved, its streams still read and written, carrying
//! nothing but its probes. When the connection's current route is lost it takes that route's
//! place at once, as a native standby does (`warm_standby`), with nothing to restart: the
//! handlers it needs already run. Every message the peer had not acknowledged is sent again on
//! it, and the peer, losing the same route, promotes its own end. Its datagram channel waits
//! parked beside it ([`StandbyDatagrams`]): a WebRTC route's channel is a live data channel and
//! cannot be rebuilt from facts as a QUIC route's is, so the promotion hands it to the caller,
//! who loads it and the call follows it (`misc::udp_restored`).

use super::includes::*;
use super::virtual_connections::resealer;
use crate::proto::misc::udp_internal_interface::UdpSplittableTypes;
use crate::proto::peer::p2p_path::P2pRoute;
use crate::proto::peer::route_move;
use crate::proto::remote::Ticket;

/// A live standby's datagram channel, held unused until the standby is promoted.
pub(crate) struct StandbyDatagrams {
    pub(crate) route_id: u64,
    pub(crate) datagrams: UdpSplittableTypes,
    pub(crate) ticket: Ticket,
}

/// What became of a lost route (`standby_took_loss`).
pub(crate) enum StandbyTook {
    /// Nothing: the loss is the caller's.
    Nothing,
    /// The route was the standby, and is forgotten.
    Forgotten,
    /// The standby replaced the route; its datagram channel, when it had one, is the caller's
    /// to load.
    Promoted(Option<Box<StandbyDatagrams>>),
}

impl<R: Ratchet> StateContainerInner<R> {
    /// Keeps `route`, proven and on `on`, warm for `peer_cid`'s connection, stopping any standby
    /// it replaces. `false`, with the route stopped, when the connection is gone.
    pub(crate) fn keep_live_standby(
        &mut self,
        peer_cid: u64,
        route: DirectP2PRemote,
        on: P2pRoute,
    ) -> bool {
        let Ok(endpoint) = self.get_endpoint_container_mut(peer_cid) else {
            route_move::stop(route);
            return false;
        };
        if let Some(previous) = endpoint.warm_standby.replace(route) {
            route_move::stop(previous);
        }
        endpoint.standby_datagrams = None;
        let _ = endpoint.p2p_path.standby_slot().kept(on, None);
        log::info!(target: "citadel", "Keeping a warm {:?} standby route to peer {peer_cid}", on.path());
        true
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
            endpoint.standby_datagrams = None;
            endpoint.p2p_path.standby_slot().cleared();
            log::info!(target: "citadel", "The warm standby route to peer {peer_cid} ended");
        }
        was
    }

    /// The route `route_id` to `peer_cid` ended or stopped delivering: forgotten when it was the
    /// standby, replaced by the standby when it was the current route and the standby never
    /// stopped.
    pub(crate) fn standby_took_loss(&mut self, peer_cid: u64, route_id: u64) -> StandbyTook {
        if self.forget_standby(peer_cid, route_id) {
            return StandbyTook::Forgotten;
        }
        self.promote_live_standby(peer_cid, route_id)
            .map_or(StandbyTook::Nothing, StandbyTook::Promoted)
    }

    /// Parks `datagrams`, the channel of the standby route `route_id`, until that standby is
    /// promoted. Dropped when `route_id` is not the kept standby.
    pub(crate) fn park_standby_datagrams(&mut self, peer_cid: u64, parked: StandbyDatagrams) {
        let Ok(endpoint) = self.get_endpoint_container_mut(peer_cid) else {
            return;
        };
        let kept = endpoint
            .warm_standby
            .as_ref()
            .map(|standby| standby.route_id);
        if kept == Some(parked.route_id) {
            endpoint.standby_datagrams = Some(Box::new(parked));
        }
    }

    /// Whether `route_id` is `peer_cid`'s current route.
    pub(crate) fn carries(&self, peer_cid: u64, route_id: u64) -> bool {
        self.active_virtual_connections
            .get(&peer_cid)
            .and_then(|vconn| vconn.endpoint_container.as_ref())
            .and_then(|endpoint| endpoint.direct_p2p_remote.as_ref())
            .is_some_and(|remote| remote.route_id == route_id)
    }

    /// The route `route_id` to `peer_cid` was lost: when it is the connection's current route,
    /// the connection is live and its standby is a route that never stopped, the standby takes
    /// its place, and its parked datagram channel is returned. `None` leaves the loss to the
    /// caller.
    pub(crate) fn promote_live_standby(
        &mut self,
        peer_cid: u64,
        route_id: u64,
    ) -> Option<Option<Box<StandbyDatagrams>>> {
        let time_tracker = self.time_tracker;
        let promotable = self
            .active_virtual_connections
            .get(&peer_cid)
            .filter(|vconn| vconn.is_active.load(Ordering::SeqCst))
            .and_then(|vconn| vconn.endpoint_container.as_ref())
            .is_some_and(|endpoint| {
                let current = endpoint.direct_p2p_remote.as_ref().map(|r| r.route_id);
                let standby = endpoint.warm_standby.as_ref().map(|s| s.revival.is_none());
                live_promotable(current, standby, route_id)
            });
        if !promotable {
            return None;
        }
        // The lost route's datagrams went with it, as on a fall back.
        self.remove_udp_channel(peer_cid);
        let vconn = self.active_virtual_connections.get_mut(&peer_cid)?;
        let endpoint = vconn.endpoint_container.as_mut()?;
        let cell = endpoint.p2p_path.clone();
        let (Some(standby), Some(on)) = (endpoint.warm_standby.take(), cell.standby_slot().route())
        else {
            return None;
        };
        cell.standby_slot().cleared();
        let parked = endpoint.standby_datagrams.take();
        let datagrams = parked.filter(|d| parked_for(Some(d.route_id), standby.route_id));
        let reseal = resealer(endpoint.ratchet_manager.get_ratchet(None), time_tracker);
        let moved = route_move::move_onto(
            &mut endpoint.direct_p2p_remote,
            standby,
            route_id,
            peer_cid,
            &mut endpoint.link_journal.lock(),
            reseal,
        );
        let Ok(lost) = moved else {
            return None;
        };
        route_move::stop(lost);
        vconn.sender = endpoint
            .direct_p2p_remote
            .as_ref()
            .map(|remote| (None, remote.p2p_primary_stream.clone()));
        cell.set(on);
        log::warn!(target: "citadel", "Route to peer {peer_cid} lost; promoted its warm {:?} standby in its place", on.path());
        Some(datagrams)
    }
}

/// Whether a standby can replace the lost route `lost`: that route is still the `current` one,
/// and the standby (`Some(live)`) is one that never stopped, with no revival to run.
fn live_promotable(current: Option<u64>, standby: Option<bool>, lost: u64) -> bool {
    current == Some(lost) && standby == Some(true)
}

/// Whether the parked channel, of route `parked`, is the promoted standby's.
fn parked_for(parked: Option<u64>, standby: u64) -> bool {
    parked == Some(standby)
}

#[cfg(test)]
#[path = "live_standby_tests.rs"]
mod tests;
