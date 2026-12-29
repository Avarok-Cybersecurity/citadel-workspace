//! The shell of the network view: reads the session and its path cells into a [`Snapshot`],
//! and sends the graph when it changes (at most once a second) and each class's path selection
//! when it changes. Both are CID-routed, to the windows attached to the session, and start once
//! a window first asks for the view (`GetNetworkTopology`): a session nobody looks at is sent
//! neither, and nothing arrives ahead of the connection reports they describe.

use super::build::{build, Built, MeView, PeerView, ServerView, Snapshot};
pub(crate) use super::facts::unix_ms;
use super::facts::{c2s_transport, current, local_nat, platform};
use super::map;
use super::origin::{located, named, origin_of};
use super::state::TopologyState;
use crate::kernel::citadel_relays::listed;
use crate::kernel::peer_paths::PeerPaths;
use crate::kernel::session_route::{Clients, SessionRoute};
use crate::kernel::workspace_relays::WorkspaceRelayCache;
use crate::kernel::Connection;
use citadel_internal_service_types::{
    InternalServiceResponse, LinkWeight, LiveNetworkTopology, NetworkTopologyNotification,
    PathSelection, PathSelectionNotification,
};
use citadel_sdk::prelude::{P2pPath, P2pPathCell, PathSelections, Ratchet, TrafficClass};
use parking_lot::RwLock;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

/// The shortest time between two graphs sent for one session.
pub(crate) const MIN_INTERVAL: Duration = Duration::from_secs(1);
/// How often an unchanged session is looked at again, for its routes' measurements.
pub(crate) const LOOK_EVERY: Duration = Duration::from_secs(2);
const CLASSES: [TrafficClass; 2] = [TrafficClass::Reliable, TrafficClass::Unreliable];

/// What the view reads, cloned out of the service so its tasks outlive no borrow.
pub(crate) struct Sources<R: Ratchet> {
    pub(crate) sessions: Arc<RwLock<HashMap<u64, Connection<R>>>>,
    pub(crate) paths: Arc<PeerPaths>,
    pub(crate) usernames: Arc<RwLock<HashMap<(u64, u64), String>>>,
    pub(crate) clients: Clients,
    pub(crate) workspace_relays: Option<Arc<WorkspaceRelayCache>>,
    pub(crate) citadel_relays: Option<Arc<crate::kernel::citadel_relays::CitadelRelays>>,
    pub(crate) relay_ips: Arc<super::relay_ip_cache::RelayIpCache>,
    pub(crate) web_transport: Option<Arc<crate::kernel::web_transport::WebTransportStandby>>,
}

impl<R: Ratchet> Clone for Sources<R> {
    fn clone(&self) -> Self {
        Self {
            sessions: self.sessions.clone(),
            paths: self.paths.clone(),
            usernames: self.usernames.clone(),
            clients: self.clients.clone(),
            workspace_relays: self.workspace_relays.clone(),
            citadel_relays: self.citadel_relays.clone(),
            relay_ips: self.relay_ips.clone(),
            web_transport: self.web_transport.clone(),
        }
    }
}

impl<R: Ratchet> Sources<R> {
    fn state(&self) -> &TopologyState {
        &self.paths.topology
    }

    /// The session's graph now, with every peer's selections; `None` without the session.
    pub(crate) fn snapshot(
        &self,
        cid: u64,
        timestamp_ms: i64,
    ) -> Option<(Built, Vec<PathSelection>)> {
        let cells = self.paths.cells_of(cid);
        let (username, in_call, citadel, server_address) = {
            let sessions = self.sessions.read();
            let conn = sessions.get(&cid)?;
            let calls: Vec<u64> = conn
                .peers
                .iter()
                .filter(|(_, p)| p.media_hold.is_some())
                .map(|(id, _)| *id)
                .collect();
            let held = self.citadel_relays.as_ref().and_then(|c| c.cache.held(cid));
            let now = std::time::UNIX_EPOCH
                + std::time::Duration::from_millis(u64::try_from(timestamp_ms).unwrap_or(0));
            let citadel = named(&listed(conn.window_relay.as_ref(), held, now));
            (
                conn.username.clone(),
                calls,
                citadel,
                conn.server_address.clone(),
            )
        };
        let workspace = self.workspace_relays.as_ref();
        let workspace = workspace.map_or_else(Vec::new, |cache| cache.granted(cid));
        let place = super::relay_ip_cache::placer(&self.relay_ips, &self.paths, cid);
        let usernames = self.usernames.read();
        let peers = cells
            .iter()
            .map(|(peer_cid, cell)| PeerView {
                peer_cid: *peer_cid,
                label: usernames
                    .get(&(cid, *peer_cid))
                    .cloned()
                    .unwrap_or_else(|| format!("Peer {peer_cid}")),
                status: cell.status(),
                current: current(cell),
                measurement: cell.measurement(),
                relay: cell
                    .relay()
                    .map(crate::kernel::requests::peer::turn::relay_report),
                relay_origin: cell
                    .relay()
                    .and_then(|r| origin_of(&r, &citadel, &workspace)),
                relay_place: place(located(cell.relay().as_ref(), &citadel, &workspace)),
                nat: cell.last_outcome().map(|o| o.peer_nat),
                failure: (cell.get() == P2pPath::ServerRelay)
                    .then(|| cell.last_outcome())
                    .flatten()
                    .and_then(|o| o.stages.iter().rev().find_map(|s| s.result.err()))
                    .map(|f| format!("{f:?}")),
                in_call: in_call.contains(peer_cid),
                webrtc: cell.on_webrtc(),
                relay_transport: cell.relay_transport(),
            })
            .collect();
        drop(usernames);
        let me = MeView {
            cid,
            username,
            platform: platform(),
            nat: local_nat(&cells),
        };
        let policy = cells.iter().find_map(|(_, cell)| cell.path_policy());
        let snapshot = Snapshot {
            policy,
            agent_instance: self.state().instance(),
            seq: self.state().next_seq(),
            timestamp_ms,
            me,
            server: ServerView {
                transport: c2s_transport(&server_address),
                web_transport: self.web_transport.as_ref().and_then(|w| w.view(cid)),
            },
            peers,
            standby: super::standby::granted(&citadel, &workspace, &place),
        };
        let built = build(snapshot);
        let selections = cells
            .iter()
            .flat_map(|(peer_cid, cell)| selections_of(&built, *peer_cid, cell.selections()))
            .collect();
        Some((built, selections))
    }

    fn send(&self, cid: u64, response: InternalServiceResponse) -> bool {
        let Some(subscribers) = self
            .sessions
            .read()
            .get(&cid)
            .map(|c| c.subscribers.clone())
        else {
            return false;
        };
        !SessionRoute::new(subscribers, self.clients.clone())
            .send(response)
            .is_empty()
    }

    /// Starts the session's emitter unless it runs: from a window's first request for the view,
    /// whose answer carried `answered`, until the session ends.
    pub(crate) fn ensure_emitter(&self, cid: u64, answered: &Built) {
        let (wake, started) = self.state().emitter(cid);
        if started {
            let sources = self.clone();
            let last = Some(super::change::shape(&answered.topology));
            crate::telemetry::span::spawn_in_current_span(async move {
                sources.emit(cid, wake, last).await
            });
        }
    }

    async fn emit(
        self,
        cid: u64,
        wake: Arc<tokio::sync::Notify>,
        mut last: Option<LiveNetworkTopology<LinkWeight>>,
    ) {
        loop {
            crate::rt::time::sleep(MIN_INTERVAL).await;
            let _ = crate::rt::time::timeout(LOOK_EVERY - MIN_INTERVAL, wake.notified()).await;
            if !self.state().emits(cid, &wake) {
                return;
            }
            let Some((built, _)) = self.snapshot(cid, unix_ms()) else {
                return;
            };
            let shape = super::change::shape(&built.topology);
            if last.as_ref() != Some(&shape) {
                last = Some(shape);
                let n = NetworkTopologyNotification {
                    cid,
                    topology: built.topology,
                    request_id: None,
                };
                let _ = self.send(cid, InternalServiceResponse::NetworkTopologyNotification(n));
            }
        }
    }

    /// Follows `cell`'s selections, sending each class's when it changes.
    pub(crate) fn follow_selections(&self, cid: u64, peer_cid: u64, cell: &P2pPathCell) {
        let sources = self.clone();
        let mut rx = cell.subscribe_selections();
        crate::telemetry::span::spawn_in_current_span(async move {
            let mut previous = PathSelections::default();
            while rx.changed().await.is_ok() {
                let now = *rx.borrow_and_update();
                if !sources.state().watched(cid) {
                    previous = now;
                    continue;
                }
                let Some((built, _)) = sources.snapshot(cid, unix_ms()) else {
                    return;
                };
                for class in CLASSES
                    .into_iter()
                    .filter(|c| now.of(*c) != previous.of(*c))
                {
                    if let Some(selection) = selection_of(&built, peer_cid, class, now) {
                        let n = PathSelectionNotification {
                            cid,
                            selection,
                            request_id: None,
                        };
                        let _ = sources
                            .send(cid, InternalServiceResponse::PathSelectionNotification(n));
                    }
                }
                previous = now;
                sources.state().wake(cid);
            }
        });
    }
}

fn selection_of(
    built: &Built,
    peer_cid: u64,
    class: TrafficClass,
    all: PathSelections,
) -> Option<PathSelection> {
    let route = built.routes.get(&peer_cid)?;
    Some(map::selection(
        peer_cid,
        route.peer,
        route.walk(),
        class,
        all.of(class)?,
    ))
}

fn selections_of(built: &Built, peer_cid: u64, all: PathSelections) -> Vec<PathSelection> {
    CLASSES
        .into_iter()
        .filter_map(|class| selection_of(built, peer_cid, class, all))
        .collect()
}
