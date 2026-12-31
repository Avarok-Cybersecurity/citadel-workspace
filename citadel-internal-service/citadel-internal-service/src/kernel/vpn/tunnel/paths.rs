//! The path a tunnel's connection takes to its server, as the agent's peer connections have it.

use citadel_internal_service_types::vpn::VpnCarrier;
use citadel_sdk::prelude::{P2pPath, P2pPathStatus, Ratchet};
use citadel_sdk::vpn::Budget;
use futures::future::BoxFuture;
use std::sync::Arc;

use super::agent_ports::Sessions;
use crate::kernel::peer_path::RouteFacts;
use crate::kernel::peer_paths::PeerPaths;
use crate::kernel::reconnect::LinkState;
use crate::kernel::vpn::other_end::OtherEnd;
use crate::kernel::Connection;

/// A path that carries packets.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Route {
    pub(crate) carrier: VpnCarrier,
    pub(crate) rtt_ms: Option<u32>,
}

/// What the shell asks of the paths.
pub(crate) trait Paths: Send {
    /// The path to `server` now; `None` while none carries packets.
    fn now(&self, server: u64) -> Option<Route>;
    /// Returns once that path may have changed.
    fn moves(&self, server: u64) -> BoxFuture<'static, ()>;
}

/// The paths of account `cid`'s connections.
pub(crate) struct AccountPaths<R: Ratchet> {
    pub(crate) paths: Arc<PeerPaths>,
    pub(crate) sessions: Sessions<R>,
    pub(crate) cid: u64,
}

impl<R: Ratchet> Paths for AccountPaths<R> {
    fn now(&self, server: u64) -> Option<Route> {
        let sessions = self.sessions.read();
        let conn = sessions.get(&self.cid)?;
        if OtherEnd::of(server) == OtherEnd::Server {
            return own_link(conn);
        }
        let cell = self.paths.cell(self.cid, server)?;
        let pair_up = conn.hellos.pair_up(server);
        route_of(cell.status(), pair_up, RouteFacts::of(&cell))
    }

    fn moves(&self, server: u64) -> BoxFuture<'static, ()> {
        if OtherEnd::of(server) == OtherEnd::Server {
            let sessions = self.sessions.read();
            return match sessions.get(&self.cid) {
                Some(conn) => conn.heal.changes(),
                None => Box::pin(std::future::pending()),
            };
        }
        let Some(cell) = self.paths.cell(self.cid, server) else {
            return Box::pin(std::future::pending());
        };
        let mut status = cell.subscribe();
        Box::pin(async move {
            let _gone = status.changed().await;
        })
    }
}

/// The session's own link, which goes to its server and through nobody.
fn own_link<R: Ratchet>(conn: &Connection<R>) -> Option<Route> {
    let up = conn.link == LinkState::Up && !conn.heal.is_on();
    let taps = conn.vpn_taps.lock();
    let (_, sink) = taps.newest(OtherEnd::Server)?;
    let carrier = VpnCarrier::Direct;
    let route = Route {
        carrier,
        rtt_ms: None,
    };
    (up && sink.budget().is_ok()).then_some(route)
}

/// What carries a connection's datagrams. On the workspace server's relay only a datagram pair
/// through one of our relays does, and nothing says which relay that is.
fn route_of(status: P2pPathStatus, pair_up: bool, facts: RouteFacts) -> Option<Route> {
    let carrier = match status.path {
        _ if status.closed => return None,
        P2pPath::Direct => VpnCarrier::Direct,
        P2pPath::PeerRelay => VpnCarrier::Contact { cid: facts.via },
        P2pPath::Turn => VpnCarrier::Relay {
            name: facts.relay.map(|relay| relay.label),
        },
        P2pPath::ServerRelay if pair_up => VpnCarrier::Relay { name: None },
        P2pPath::ServerRelay => return None,
    };
    let rtt_ms = facts.rtt_ms;
    Some(Route { carrier, rtt_ms })
}

#[cfg(test)]
mod tests {
    use super::*;
    use citadel_internal_service_types::RelayReport;

    fn on(path: P2pPath, closed: bool) -> P2pPathStatus {
        P2pPathStatus {
            path,
            relayed_both: false,
            upgrading: false,
            closed,
        }
    }

    fn carrier(path: P2pPath, facts: RouteFacts) -> Option<VpnCarrier> {
        route_of(on(path, false), false, facts).map(|route| route.carrier)
    }

    #[test]
    fn each_path_is_named_as_what_it_is_and_never_as_direct_by_default() {
        let nothing = RouteFacts::default;
        let relay = RelayReport {
            label: "Avarok relay 1".into(),
            region: None,
        };
        let named = RouteFacts {
            relay: Some(relay),
            ..nothing()
        };
        let by_alex = RouteFacts {
            via: Some(7),
            ..nothing()
        };
        assert_eq!(
            carrier(P2pPath::Direct, nothing()),
            Some(VpnCarrier::Direct)
        );
        let name = Some("Avarok relay 1".to_string());
        assert_eq!(
            carrier(P2pPath::Turn, named),
            Some(VpnCarrier::Relay { name })
        );
        let unnamed = VpnCarrier::Relay { name: None };
        assert_eq!(carrier(P2pPath::Turn, nothing()), Some(unnamed));
        let alex = VpnCarrier::Contact { cid: Some(7) };
        assert_eq!(carrier(P2pPath::PeerRelay, by_alex), Some(alex));
        let somebody = VpnCarrier::Contact { cid: None };
        assert_eq!(carrier(P2pPath::PeerRelay, nothing()), Some(somebody));
    }

    #[test]
    fn a_closed_path_and_the_workspace_servers_relay_carry_nothing_and_a_pair_beside_it_does() {
        assert_eq!(carrier(P2pPath::ServerRelay, RouteFacts::default()), None);
        let closed = route_of(on(P2pPath::Direct, true), true, RouteFacts::default());
        assert_eq!(closed, None);
        let paired = route_of(on(P2pPath::ServerRelay, false), true, RouteFacts::default());
        let unnamed = VpnCarrier::Relay { name: None };
        assert_eq!(paired.map(|route| route.carrier), Some(unnamed));
    }
}
