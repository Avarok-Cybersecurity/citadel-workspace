//! What may change whether a connection's route carries a class of traffic: its path, its route
//! (a route replaced by another on the same path changes no status), and its class gates. What
//! waits for a route to carry VPN traffic (`vpn_want`, `link::p2p::relay_remake`) wakes on these.

use super::*;
use citadel_io::tokio::sync::watch;

/// Receivers of a connection's path, attaches and gates, each change seen once.
pub(crate) struct RouteChanges {
    status: watch::Receiver<P2pPathStatus>,
    attaches: watch::Receiver<u64>,
    gates: watch::Receiver<super::super::class_gates::ClassGates>,
}

impl RouteChanges {
    /// Returns at the next change not yet seen; `false` once the connection's cell is gone, after
    /// which nothing changes again.
    pub(crate) async fn changed(&mut self) -> bool {
        citadel_io::tokio::select! {
            seen = self.status.changed() => seen.is_ok(),
            seen = self.attaches.changed() => seen.is_ok(),
            seen = self.gates.changed() => seen.is_ok(),
        }
    }
}

impl P2pPathCell {
    /// Every change from now on of what decides whether the route carries a class of traffic.
    pub(crate) fn route_changes(&self) -> RouteChanges {
        RouteChanges {
            status: self.0.status.subscribe(),
            attaches: self.quality().subscribe_attaches(),
            gates: self.0.gates.subscribe(),
        }
    }
}
