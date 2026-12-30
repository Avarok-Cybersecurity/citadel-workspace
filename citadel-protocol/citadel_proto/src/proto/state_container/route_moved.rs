//! A WebRTC route whose connection ICE moved onto another path under it: the same route, its
//! streams and keys untouched, now relayed where it was direct or the other way round. Whatever
//! place the route holds learns the path it is on.

use super::includes::*;
use crate::proto::peer::p2p_path::P2pRoute;
use citadel_wire::udp_traversal::turn_relay::RelayChoice;

impl<R: Ratchet> StateContainerInner<R> {
    /// Route `route_id` to `peer_cid` is on `on` now, through `relay`.
    pub(crate) fn route_moved_under(
        &mut self,
        peer_cid: u64,
        route_id: u64,
        on: P2pRoute,
        relay: RelayChoice,
    ) {
        let Ok(endpoint) = self.get_endpoint_container_mut(peer_cid) else {
            return;
        };
        let holds = |route: &&mut DirectP2PRemote| route.route_id == route_id;
        if let Some(current) = endpoint.direct_p2p_remote.as_mut().filter(holds) {
            current.relay = relay.clone();
            endpoint.p2p_path.moved_under(on, relay);
        } else if let Some(standby) = endpoint.warm_standby.as_mut().filter(holds) {
            standby.relay = relay;
            endpoint.p2p_path.standby_slot().moved_under(on);
        } else if let Some(candidate) = endpoint.return_candidate.as_mut() {
            candidate.moved_under(route_id, on, relay);
        }
    }
}
