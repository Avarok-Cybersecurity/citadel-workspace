//! Moving a connection from its current route onto another, make-before-break: the route it
//! leaves carried its traffic until the new one was proven, and every message the peer had not
//! acknowledged is sent again on the new one. A promoted standby takes a lost route's place this
//! way (`live_standby`), and a proven direct route takes back the relayed route that replaced it
//! once both ends of the pair hold one ([`StateContainerInner::commit_return`]).

use super::includes::*;
use super::virtual_connections::resealer;
use crate::proto::peer::p2p_path::P2pRoute;
use crate::proto::peer::route_move;
use crate::proto::state_container::live_standby::StandbyDatagrams;

/// A proven direct route held unused beside the relayed one, with its parked datagram channel,
/// until both ends of the pair agree to move onto it.
pub(crate) struct ReturnCandidate {
    remote: DirectP2PRemote,
    on: P2pRoute,
    datagrams: Option<StandbyDatagrams>,
}

impl<R: Ratchet> StateContainerInner<R> {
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
        let time_tracker = self.time_tracker;
        self.remove_udp_channel(peer_cid);
        let Some(endpoint) = self
            .active_virtual_connections
            .get_mut(&peer_cid)
            .and_then(|vconn| vconn.endpoint_container.as_mut())
        else {
            route_move::stop(onto);
            return false;
        };
        let reseal = resealer(endpoint.ratchet_manager.get_ratchet(None), time_tracker);
        let moved = route_move::move_onto(
            &mut endpoint.direct_p2p_remote,
            onto,
            from,
            peer_cid,
            &mut endpoint.link_journal.lock(),
            reseal,
        );
        let Ok(left) = moved else {
            return false;
        };
        route_move::stop(left);
        let primary = endpoint
            .direct_p2p_remote
            .as_ref()
            .map(|remote| (None, remote.p2p_primary_stream.clone()));
        endpoint.p2p_path.set(on);
        if let Some(vconn) = self.active_virtual_connections.get_mut(&peer_cid) {
            vconn.sender = primary;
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
