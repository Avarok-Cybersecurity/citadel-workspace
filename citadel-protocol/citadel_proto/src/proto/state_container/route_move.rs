//! A sideways move of a peer connection's live route ([`crate::proto::peer::route_move`]) on
//! the state container: the outbound sender and the disconnect notifier follow the new route.

use super::includes::*;
use super::route_return::SwapRefused;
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
        let old = self
            .swap_route(peer_cid, provisional, from_route)
            .map_err(|refused| match refused {
                SwapRefused::Gone => error!(ErrorCode::StateVconnUpgradeFailed),
                SwapRefused::RouteChanged => {
                    NetworkError::msg("the connection left the route the move started from")
                }
            })?;
        if let Some(notifier) = p2p_disconnect_notifier {
            if let Ok(endpoint) = self.get_endpoint_container_mut(peer_cid) {
                endpoint.p2p_disconnect_notifier = Some(notifier);
            }
        }
        Ok(old)
    }
}
