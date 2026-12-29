//! Parking a P2P virtual connection whose peer's session ended involuntarily (reattach v3, P2P.md
//! §6.1), and ending it when the park outlives its grace. A parked connection keeps everything
//! its resumption needs: its ratchet, its chains (on the path cell, which the application's
//! `PeerChannel` shares) and the channel itself.

use super::includes::*;
use crate::proto::peer::p2p_path::P2pPathCell;

/// A parked connection, by what its expiry must match to end it.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) struct Parked {
    pub(crate) connection_id: Ticket,
    pub(crate) generation: u64,
}

impl<R: Ratchet> StateContainerInner<R> {
    /// Parks the connection with `peer_cid` when it resumes by proof; `None` leaves it as it is,
    /// for the caller to end as before. Its UDP channel goes: the peer's end of it is gone.
    pub(crate) fn park_virtual_connection(&mut self, peer_cid: u64) -> Option<Parked> {
        let vconn = self.active_virtual_connections.get(&peer_cid)?;
        let path = &vconn.endpoint_container.as_ref()?.p2p_path;
        if !path.resumes_by_proof() {
            return None;
        }
        let parked = Parked {
            connection_id: vconn.p2p_connection_id,
            generation: path.park_slot().park(),
        };
        self.remove_udp_channel(peer_cid);
        Some(parked)
    }

    /// The park the connection with `peer_cid` is in, and its path cell; `None` while it runs.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn current_park(&self, peer_cid: u64) -> Option<(Parked, P2pPathCell)> {
        let vconn = self.active_virtual_connections.get(&peer_cid)?;
        let path = &vconn.endpoint_container.as_ref()?.p2p_path;
        let parked = Parked {
            connection_id: vconn.p2p_connection_id,
            generation: path.park_slot().parked()?,
        };
        Some((parked, path.clone()))
    }

    /// The path cell of the connection with `peer_cid`, when it is parked: what is sent on it
    /// waits until it runs again.
    pub(crate) fn parked_path(&self, peer_cid: u64) -> Option<P2pPathCell> {
        let vconn = self.active_virtual_connections.get(&peer_cid)?;
        let path = &vconn.endpoint_container.as_ref()?.p2p_path;
        path.is_parked().then(|| path.clone())
    }

    /// The park `parked` outlived its grace: the connection ends, as it would have when the
    /// peer's session ended. `false` when it resumed, or another connection or park replaced it.
    pub(crate) fn end_parked(&mut self, peer_cid: u64, parked: Parked) -> bool {
        let current = self
            .active_virtual_connections
            .get(&peer_cid)
            .filter(|vconn| vconn.p2p_connection_id == parked.connection_id)
            .and_then(|vconn| vconn.endpoint_container.as_ref())
            .is_some_and(|endpoint| {
                endpoint.p2p_path.park_slot().parked() == Some(parked.generation)
            });
        if !current {
            return false;
        }
        let _ = self.end_virtual_connection(peer_cid);
        let _ = self.fail_transfers_with_peer(peer_cid, "the peer disconnected");
        true
    }
}

/// A link taken out of an ending session to be carried to the next (P2P.md §6.2).
#[cfg(not(target_family = "wasm"))]
pub(crate) type TakenLink<R> = (
    u64,
    VirtualConnection<R>,
    Option<(Ticket, crate::proto::peer::negotiation::reason::PeerClosing)>,
);

#[cfg(not(target_family = "wasm"))]
impl<R: Ratchet> StateContainerInner<R> {
    /// Takes out every link that resumes by proof, parked: nothing is sent on it until its peer
    /// commits the resume. Its UDP channel and every route bound to the ending session go with
    /// the session ([`detach_routes`]).
    pub(crate) fn take_resumable_links(&mut self) -> Vec<TakenLink<R>> {
        let resumable: Vec<u64> = self
            .active_virtual_connections
            .iter()
            .filter(|(_, vconn)| {
                vconn
                    .endpoint_container
                    .as_ref()
                    .is_some_and(|endpoint| endpoint.p2p_path.resumes_by_proof())
            })
            .map(|(peer_cid, _)| *peer_cid)
            .collect();
        resumable
            .into_iter()
            .filter_map(|peer_cid| {
                self.remove_udp_channel(peer_cid);
                let mut vconn = self.active_virtual_connections.remove(&peer_cid)?;
                detach_routes(&mut vconn);
                if let Some(endpoint) = vconn.endpoint_container.as_ref() {
                    let _ = endpoint.p2p_path.park_slot().park();
                }
                Some((peer_cid, vconn, self.peer_closings.remove(&peer_cid)))
            })
            .collect()
    }

    /// Takes up a link carried from this account's previous session.
    pub(crate) fn adopt_link(&mut self, (peer_cid, vconn, closing): TakenLink<R>) {
        if let Some(endpoint) = vconn.endpoint_container.as_ref() {
            self.relay_index
                .register(peer_cid, endpoint.p2p_path.byte_counters());
        }
        if let Some(closing) = closing {
            self.peer_closings.insert(peer_cid, closing);
        }
        self.active_virtual_connections.insert(peer_cid, vconn);
    }
}

/// A carried link keeps nothing bound to the session it leaves. Its direct route, warm standby,
/// probe link and path work are read and written by tasks of that session, which hold it: kept, they would
/// keep the ended session alive, so its end would never be reported and the application would
/// never sign in again to resume the link. Each is dropped here, which stops it, and with it the
/// route's disconnect reporter. What the direct route had not delivered is journaled, and goes
/// again after the resume, which is relayed (P2P.md §6.3); the link's path work begins anew then
/// (`link::p2p::resumed_path`).
#[cfg(not(target_family = "wasm"))]
fn detach_routes<R: Ratchet>(vconn: &mut VirtualConnection<R>) {
    vconn.sender = None;
    let Some(endpoint) = vconn.endpoint_container.as_mut() else {
        return;
    };
    let had_route = endpoint.direct_p2p_remote.take().is_some();
    drop(endpoint.warm_standby.take());
    endpoint.standby_datagrams = None;
    endpoint.return_candidate = None;
    endpoint.direct_probe.clear();
    drop(endpoint.p2p_disconnect_notifier.take());
    if let Some(next) = endpoint.next_path.as_mut() {
        next.detach();
    }
    if had_route {
        endpoint.p2p_path.fall_back_to_server_relay();
    }
}
