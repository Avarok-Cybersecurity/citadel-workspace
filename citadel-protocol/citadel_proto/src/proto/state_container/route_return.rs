//! Moving a connection from its current route onto another, make-before-break: the route it
//! leaves carried its traffic until the new one was proven, and every message the peer had not
//! acknowledged is sent again on the new one. A promoted standby takes a lost route's place this
//! way (`live_standby`), and a proven direct route takes back the relayed route that replaced it
//! ([`StateContainerInner::return_onto`]).

use super::includes::*;
use super::virtual_connections::resealer;
use crate::proto::peer::p2p_path::P2pRoute;
use crate::proto::peer::route_move;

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

    /// Moves `peer_cid`'s connection from its current route onto `direct`, proven on `on`.
    /// `false`, with `direct` stopped, when the connection has no route to leave.
    pub(crate) fn return_onto(
        &mut self,
        peer_cid: u64,
        direct: DirectP2PRemote,
        on: P2pRoute,
    ) -> bool {
        let Some(from) = self.current_route(peer_cid) else {
            route_move::stop(direct);
            return false;
        };
        let moved = self.move_route(peer_cid, direct, from, on);
        if moved {
            log::info!(target: "citadel", "The connection to peer {peer_cid} moved back onto a {:?} route", on.path());
        }
        moved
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
