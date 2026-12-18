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
        // What waits to be sent is let go, to be refused by the ended connection.
        let ended = self.end_virtual_connection(peer_cid);
        if let Some(endpoint) = ended.as_ref().and_then(|v| v.endpoint_container.as_ref()) {
            let _ = endpoint.p2p_path.park_slot().unpark();
        }
        let _ = self.fail_transfers_with_peer(peer_cid, "the peer disconnected");
        true
    }
}
