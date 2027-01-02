//! Moving a connection from its current route onto another, make-before-break: the route it
//! leaves carried its traffic until the new one was proven, and every message the peer had not
//! acknowledged is sent again on the new one. A promoted standby takes a lost route's place this
//! way (`live_standby`), and a proven direct route takes back the relayed route that replaced it
//! once both ends of the pair hold one ([`StateContainerInner::commit_return`]).

use super::includes::*;
use super::virtual_connections::resealer;
use crate::proto::peer::p2p_path::P2pRoute;
use crate::proto::peer::route_move::{self, MoveRefused};
use crate::proto::state_container::live_standby::StandbyDatagrams;
use citadel_wire::udp_traversal::turn_relay::RelayChoice;

/// A proven direct route held unused beside the relayed one, with its parked datagram channel,
/// until both ends of the pair agree to move onto it.
pub(crate) struct ReturnCandidate {
    remote: DirectP2PRemote,
    on: P2pRoute,
    datagrams: Option<StandbyDatagrams>,
}

impl ReturnCandidate {
    /// Its route, when it is `route_id`, is on `on` now, through `relay`.
    pub(super) fn moved_under(&mut self, route_id: u64, on: P2pRoute, relay: RelayChoice) {
        if self.remote.route_id == route_id {
            self.remote.relay = relay;
            self.on = on;
        }
    }
}

/// Why [`StateContainerInner::swap_route`] did not move a connection. The route offered was stopped.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum SwapRefused {
    /// The connection, or its endpoint, is gone.
    Gone,
    /// The connection is no longer on the route the swap started from.
    RouteChanged,
}

impl<R: Ratchet> StateContainerInner<R> {
    /// The one route swap: puts `onto` in place of `peer_cid`'s route `from` and returns the route
    /// it left, for the caller to stop or keep. The left route's datagram channel ends here, so
    /// the agent reads it as ended at once; the new route's channel is loaded by its caller. The
    /// outbound sender follows the new route.
    pub(crate) fn swap_route(
        &mut self,
        peer_cid: u64,
        onto: DirectP2PRemote,
        from: u64,
    ) -> Result<DirectP2PRemote, SwapRefused> {
        let time_tracker = self.time_tracker;
        let Some(endpoint) = self
            .active_virtual_connections
            .get_mut(&peer_cid)
            .and_then(|vconn| vconn.endpoint_container.as_mut())
        else {
            route_move::stop(onto);
            return Err(SwapRefused::Gone);
        };
        let reseal = resealer(endpoint.ratchet_manager.get_ratchet(None), time_tracker);
        let left = route_move::move_onto(
            &mut endpoint.direct_p2p_remote,
            onto,
            from,
            peer_cid,
            &mut endpoint.link_journal.lock(),
            reseal,
        )
        .map_err(|MoveRefused::RouteChanged| SwapRefused::RouteChanged)?;
        self.remove_udp_channel(peer_cid);
        if let Some(vconn) = self.active_virtual_connections.get_mut(&peer_cid) {
            vconn.sender = vconn
                .endpoint_container
                .as_ref()
                .and_then(|endpoint| endpoint.direct_p2p_remote.as_ref())
                .map(|remote| (None, remote.p2p_primary_stream.clone()));
        }
        Ok(left)
    }

    /// Moves `peer_cid`'s connection from route `from` onto `onto`, on `on`, and stops the route
    /// it left. The left route's datagrams go with it. `false`, with `onto` stopped, when the
    /// connection is gone or its route is no longer `from`.
    pub(super) fn move_route(
        &mut self,
        peer_cid: u64,
        onto: DirectP2PRemote,
        from: u64,
        on: P2pRoute,
    ) -> bool {
        let Ok(left) = self.swap_route(peer_cid, onto, from) else {
            return false;
        };
        route_move::stop(left);
        if let Ok(endpoint) = self.get_endpoint_container_mut(peer_cid) {
            route_move::publish(&endpoint.p2p_path, &endpoint.direct_p2p_remote, on);
        }
        true
    }

    /// Holds `direct`, proven on `on`, beside the current route until the pair settles whether
    /// both move onto it, stopping any candidate it replaces. `false`, with `direct` stopped,
    /// when the connection is gone.
    pub(crate) fn hold_return(
        &mut self,
        peer_cid: u64,
        direct: DirectP2PRemote,
        on: P2pRoute,
    ) -> bool {
        let Ok(endpoint) = self.get_endpoint_container_mut(peer_cid) else {
            route_move::stop(direct);
            return false;
        };
        let candidate = ReturnCandidate {
            remote: direct,
            on,
            datagrams: None,
        };
        if let Some(previous) = endpoint.return_candidate.replace(Box::new(candidate)) {
            route_move::stop(previous.remote);
        }
        true
    }

    /// Parks `datagrams`, the channel of the held candidate `route_id`, until it is committed.
    /// Dropped when `route_id` is not the held candidate.
    pub(crate) fn park_return_datagrams(&mut self, peer_cid: u64, parked: StandbyDatagrams) {
        let Ok(endpoint) = self.get_endpoint_container_mut(peer_cid) else {
            return;
        };
        if let Some(candidate) = endpoint.return_candidate.as_mut() {
            if candidate.remote.route_id == parked.route_id {
                candidate.datagrams = Some(parked);
            }
        }
    }

    /// The pair agreed: moves the connection onto the held candidate. Its parked datagram
    /// channel is the caller's to load. `None` when there was no candidate or the move failed.
    pub(crate) fn commit_return(&mut self, peer_cid: u64) -> Option<Option<StandbyDatagrams>> {
        let candidate = self
            .get_endpoint_container_mut(peer_cid)
            .ok()?
            .return_candidate
            .take()?;
        let ReturnCandidate {
            remote,
            on,
            datagrams,
        } = *candidate;
        let Some(from) = self.current_route(peer_cid) else {
            route_move::stop(remote);
            return None;
        };
        if !self.move_route(peer_cid, remote, from, on) {
            return None;
        }
        log::info!(target: "citadel", "The connection to peer {peer_cid} moved back onto a {:?} route", on.path());
        Some(datagrams)
    }

    /// The pair did not agree: stops the held candidate, if any. The connection stays where it is.
    pub(crate) fn drop_return(&mut self, peer_cid: u64) {
        if let Ok(endpoint) = self.get_endpoint_container_mut(peer_cid) {
            if let Some(candidate) = endpoint.return_candidate.take() {
                route_move::stop(candidate.remote);
            }
        }
    }

    /// The route `route_id` ended: forgets it if it was the held candidate. `true` when it was.
    pub(crate) fn forget_return(&mut self, peer_cid: u64, route_id: u64) -> bool {
        let Ok(endpoint) = self.get_endpoint_container_mut(peer_cid) else {
            return false;
        };
        let was = endpoint
            .return_candidate
            .as_ref()
            .is_some_and(|candidate| candidate.remote.route_id == route_id);
        if was {
            endpoint.return_candidate = None;
            log::info!(target: "citadel", "The direct route held for a move back to peer {peer_cid} ended");
        }
        was
    }

    /// The id of `peer_cid`'s current route, if it has one.
    pub(crate) fn current_route(&self, peer_cid: u64) -> Option<u64> {
        self.active_virtual_connections
            .get(&peer_cid)?
            .endpoint_container
            .as_ref()?
            .direct_p2p_remote
            .as_ref()
            .map(|remote| remote.route_id)
    }
}
