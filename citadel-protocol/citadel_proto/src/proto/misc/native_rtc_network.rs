//! Where a native node can be reached for a WebRTC path, and whether that still holds.

use std::net::SocketAddr;
use std::sync::Arc;

use citadel_io::egress_use::Use;
use citadel_io::tokio::sync::watch;
use citadel_wire::exports::tokio_rustls::rustls;
use citadel_wire::foothold::Foothold;
use citadel_wire::stun_servers::StunServers;
use citadel_wire::udp_traversal::webrtc::{local_ips, RelaySource, RtcReach};

use super::super::local_rebind::LocalRebinder;
use crate::proto::peer::p2p_ice_plan::IcePlan;

/// What an end needs of the node to say where it can be reached.
pub(super) struct Network {
    stun_servers: StunServers,
    tls: Arc<rustls::ClientConfig>,
    rebinder: LocalRebinder,
    /// What the path is for.
    what: Option<Use>,
    route: Option<Leaving>,
}

/// How the route's packets leave this device, as long as they do.
struct Leaving {
    first_hop: SocketAddr,
    foothold: Arc<Foothold>,
    lost: watch::Receiver<bool>,
}

impl Network {
    pub(super) fn new(
        stun_servers: StunServers,
        tls: Arc<rustls::ClientConfig>,
        rebinder: LocalRebinder,
    ) -> Self {
        Self {
            stun_servers,
            tls,
            rebinder,
            what: citadel_io::egress_use::current(),
            route: None,
        }
    }

    /// How a peer reaches this node now, as far as `ice` allows.
    pub(super) async fn reach(&self, ice: IcePlan) -> RtcReach {
        let relay = RelaySource {
            servers: ice.relays,
            tls: self.tls.clone(),
        };
        if ice.relay_only {
            return RtcReach::RelayOnly(relay);
        }
        RtcReach::Any {
            local_ips: local_ips().await,
            stun_servers: self.stun_servers.clone(),
            relay: (!relay.servers.is_empty()).then_some(relay),
        }
    }

    /// The route sends to `first_hop` first, as far as is known yet.
    pub(super) fn follows(&mut self, first_hop: Option<SocketAddr>) {
        let known = self.route.as_ref().map(|route| route.first_hop);
        if let Some(first_hop) = first_hop.filter(|hop| Some(*hop) != known) {
            self.leaves_for(first_hop);
        }
    }

    /// The route's packets leave for `first_hop` as the OS would send them now.
    fn leaves_for(&mut self, first_hop: SocketAddr) {
        let foothold = self.rebinder.foothold(first_hop, self.what);
        self.route = Some(Leaving {
            first_hop,
            lost: foothold.watch(),
            foothold,
        });
    }

    /// How a peer reaches this node, when that is not where it last was: the network changed
    /// under the route, or the route is `silent`. The change is then dealt with, and only the
    /// next one is told of.
    pub(super) async fn moved_to(&mut self, ice: IcePlan, silent: bool) -> Option<RtcReach> {
        let route = self.route.as_ref();
        let uprooted = route.is_some_and(|route| route.foothold.is_lost());
        if !uprooted && !silent {
            return None;
        }
        if let Some(first_hop) = route.map(|route| route.first_hop) {
            self.leaves_for(first_hop);
        }
        Some(self.reach(ice).await)
    }

    /// Resolves each time a change of the network takes the way the route's packets leave.
    pub(super) async fn uprooted(&mut self) {
        if let Some(route) = &mut self.route {
            while route.lost.changed().await.is_ok() {
                if *route.lost.borrow_and_update() {
                    return;
                }
            }
        }
        std::future::pending().await
    }
}

#[cfg(test)]
#[path = "native_rtc_network_tests.rs"]
mod tests;
