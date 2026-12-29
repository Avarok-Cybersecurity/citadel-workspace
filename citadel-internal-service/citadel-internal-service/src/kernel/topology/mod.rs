//! The session's network view (DESIGN.md P2) and its path selections and pins (P3).

pub(crate) mod build;
mod change;
mod edges;
pub(crate) mod emit;
mod facts;
mod hop;
mod layout;
pub(crate) mod map;
mod nodes;
pub(crate) mod origin;
mod policy;
pub(crate) mod relay_ip_cache;
pub(crate) mod relay_ips;
mod relay_legs;
mod route_nodes;
pub(crate) mod standby;
pub(crate) mod state;
mod web_transport;

use crate::kernel::CitadelWorkspaceService;
use citadel_sdk::prelude::{P2pPathCell, Ratchet};

impl<T, R: Ratchet> CitadelWorkspaceService<T, R> {
    pub(crate) fn topology_sources(&self) -> emit::Sources<R> {
        emit::Sources {
            sessions: self.server_connection_map.clone(),
            paths: self.peer_paths.clone(),
            usernames: self.peer_username_cache.clone(),
            clients: self.tx_to_localhost_clients.clone(),
            workspace_relays: self.workspace_relays.clone(),
            citadel_relays: self.citadel_relays.clone(),
            relay_ips: self.relay_ips.clone(),
            web_transport: self.web_transport.clone(),
        }
    }

    /// `cid`'s connection to `peer_cid` came up on `cell`: it takes the session's pins for that
    /// peer, its selections are followed, and a watched session's view is looked at again.
    pub(crate) fn topology_track(&self, cid: u64, peer_cid: u64, cell: &P2pPathCell) {
        for (class, path) in self.peer_paths.topology.pins_of(cid, peer_cid) {
            cell.pin_path(map::traffic(class), Some(map::ranked(path)));
        }
        let sources = self.topology_sources();
        sources.follow_selections(cid, peer_cid, cell);
        self.peer_paths.topology.wake(cid);
    }
}
