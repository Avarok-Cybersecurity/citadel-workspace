//! A sideways move of a peer connection's live route ([`crate::proto::peer::route_move`]) on
//! the state container: the outbound sender and the disconnect notifier follow the new route.

use super::includes::*;
use super::virtual_connections::resealer;
use crate::proto::peer::route_move::{self, MoveRefused};
use citadel_io::{error, ErrorCode};

impl<R: Ratchet> StateContainerInner<R> {
    /// Moves `peer_cid`'s connection from its route `from_route` onto `provisional`, returning
    /// the route it left (still running). A move from a route the connection no longer holds is
    /// refused, with `provisional` stopped.
    pub(crate) fn move_direct_p2p_connection(
        &mut self,
        provisional: DirectP2PRemote,
        peer_cid: u64,
        from_route: u64,
        p2p_disconnect_notifier: Option<
            citadel_io::tokio::sync::oneshot::Sender<P2PDisconnectSignal>,
        >,
    ) -> Result<DirectP2PRemote, NetworkError> {
        let time_tracker = self.time_tracker;
        let vconn = self
            .active_virtual_connections
            .get_mut(&peer_cid)
            .ok_or_else(|| error!(ErrorCode::StateVconnUpgradeFailed))?;
        let Some(endpoint) = vconn.endpoint_container.as_mut() else {
            route_move::stop(provisional);
            return Err(error!(ErrorCode::StateVconnUpgradeFailed));
        };
        let reseal = resealer(endpoint.ratchet_manager.get_ratchet(None), time_tracker);
        let old = route_move::move_onto(
            &mut endpoint.direct_p2p_remote,
            provisional,
            from_route,
            peer_cid,
            &mut endpoint.direct_journal.lock(),
            reseal,
        )
        .map_err(|MoveRefused::RouteChanged| {
            NetworkError::msg("the connection left the route the move started from")
        })?;
        vconn.sender = endpoint
            .direct_p2p_remote
            .as_ref()
            .map(|remote| (None, remote.p2p_primary_stream.clone()));
        if let Some(notifier) = p2p_disconnect_notifier {
            endpoint.p2p_disconnect_notifier = Some(notifier);
        }
        Ok(old)
    }
}
