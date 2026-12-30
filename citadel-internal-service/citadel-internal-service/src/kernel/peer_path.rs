//! Reports a peer connection's path to the application as it changes.
//!
//! A peer connection is delivered as soon as it works over the server relay; the SDK upgrades it
//! to a direct (or TURN) path in the background, and falls back to the relay if that path is
//! lost. `PeerConnectSuccess` carries the path at delivery; every later change is forwarded as a
//! `PeerPathChangedNotification`, routed to whichever localhost connection owns the session at
//! that moment.

use crate::kernel::reconnect::instance::Instance;
use crate::kernel::requests::peer::turn::{path_report, relay_report};
use crate::kernel::session_route::SessionRoute;
use crate::kernel::supervisor::{Signal, Supervisors};
use crate::kernel::Connection;
use citadel_internal_service_types::{
    InternalServiceResponse, P2pPathReport, PeerPathChangedNotification, RelayReport,
};
use citadel_sdk::logging::info;
use citadel_sdk::logging::warn;
use citadel_sdk::prelude::{P2pPathCell, P2pPathStatus, Ratchet, UdpChannel};
use parking_lot::RwLock;
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::mpsc::UnboundedReceiver;
use tokio::sync::watch;

/// A subscription taken before the connection is reported, so no change can fall between the
/// report and the first forwarded notification.
pub(crate) struct PathWatch {
    rx: watch::Receiver<P2pPathStatus>,
    cell: P2pPathCell,
}

impl PathWatch {
    pub(crate) fn new(cell: &P2pPathCell) -> Self {
        Self {
            rx: cell.subscribe(),
            cell: cell.clone(),
        }
    }

    #[cfg(feature = "test-seams")]
    pub(crate) fn subscription(&self) -> watch::Receiver<P2pPathStatus> {
        self.rx.clone()
    }

    /// The path and upgrade state to report with `PeerConnectSuccess`.
    pub(crate) fn current(&self) -> (P2pPathReport, bool) {
        let status = *self.rx.borrow();
        (path_report(status.path), status.upgrading)
    }

    /// Forwards every later change until the connection closes.
    ///
    /// The account's supervisor hears the connection come up, and each change of its path
    /// (kernel/supervisor). Its loss comes from the disconnect path, which knows whether the
    /// user ended it, and from `closed`, called once when the path closes or its cell is gone:
    /// a connection the SDK let go of without a disconnect report reaching the agent is ended
    /// then (responses/peer_link_failed.rs).
    pub(crate) fn forward(
        self,
        (cid, peer_cid): (u64, u64),
        connection: Option<Instance>,
        route: SessionRoute,
        supervisors: Arc<Supervisors>,
        moved: impl Fn() + Send + 'static,
        closed: impl FnOnce() + Send + 'static,
    ) {
        let path = path_report(self.rx.borrow().path);
        supervisors.signal(cid, Signal::PeerUp(peer_cid, path, connection));
        let cell = self.cell;
        crate::telemetry::span::spawn_in_current_span(follow(
            self.rx,
            move |previous, status| {
                if lost_its_direct_route(previous, status) {
                    ask_for_udp_back(&supervisors, cid, peer_cid);
                }
                if previous.path != status.path {
                    moved();
                }
                supervisors.signal(cid, Signal::PeerPath(peer_cid, path_report(status.path)));
                let notification = notification(cid, peer_cid, status, RouteFacts::of(&cell));
                if notification.is_some_and(|n| route.send(n).is_empty()) {
                    info!(target: "citadel", "[PeerPath] No localhost connection owns CID {cid}; path change for peer {peer_cid} dropped");
                }
            },
            closed,
        ));
    }

    /// `forward`, held until the caller has delivered the `PeerConnectSuccess` it follows.
    ///
    /// The dialler's success is sent by whoever called `dial`, after it returns; forwarding from
    /// inside `dial` let a path that settled at once reach the application first, and the success
    /// that followed set it back to "upgrading" for good (citadel-workspace run 49704181162).
    pub(crate) fn forward_after_success(
        self,
        pair: (u64, u64),
        connection: Option<Instance>,
        route: SessionRoute,
        supervisors: Arc<Supervisors>,
        moved: impl Fn() + Send + 'static,
        closed: impl FnOnce() + Send + 'static,
    ) -> HeldForward {
        HeldForward(Box::new(move || {
            self.forward(pair, connection, route, supervisors, moved, closed)
        }))
    }
}

/// A connection's path forwarding, waiting for its success to be delivered.
#[must_use = "a connection whose path is never followed is never ended when its path closes"]
pub(crate) struct HeldForward(Box<dyn FnOnce() + Send>);

impl HeldForward {
    pub(crate) fn start(self) {
        (self.0)()
    }
}

/// Hands every change of `rx` to `changed` with the status before it, until the path closes or
/// its cell is dropped; then calls `closed`, once.
pub(crate) async fn follow(
    mut rx: watch::Receiver<P2pPathStatus>,
    mut changed: impl FnMut(P2pPathStatus, P2pPathStatus),
    closed: impl FnOnce(),
) {
    let mut previous = *rx.borrow();
    while rx.changed().await.is_ok() {
        let status = *rx.borrow_and_update();
        if status.closed {
            break;
        }
        changed(previous, status);
        previous = status;
    }
    closed();
}

/// Whether this change is a live connection's direct (or TURN) route ending: it fell back to
/// the server relay, and the UDP channel went with the route.
pub(crate) fn lost_its_direct_route(previous: P2pPathStatus, now: P2pPathStatus) -> bool {
    previous.is_p2p() && !now.is_p2p() && !now.closed
}

/// The SDK retries a lost route on its own, a couple of seconds later, but a retry brings the
/// UDP channel back only when asked; otherwise the route returns without it and the call on it
/// stays silent for as long as the connection lasts. Asking now, before that first retry's
/// rendezvous, makes it the one that restores UDP (a connection that began without UDP is not
/// given one: the SDK restores only what the connection began with). Asking for UDP asks for no
/// retry: a route released as unused stays released until a call asks for one.
fn ask_for_udp_back(supervisors: &Supervisors, cid: u64, peer_cid: u64) {
    let Some(control) = supervisors.path_control(cid, peer_cid) else {
        return;
    };
    control.restore_udp_on_retry();
    info!(target: "citadel", "[PeerPath] {cid}: route to {peer_cid} fell back; asked for its UDP channel back with the next retry");
}

/// A recovery that began with UDP restores the UDP channel (`PathControl::upgrade`); each one
/// replaces the channel that ended with the route it rode. A live call moves to it, and
/// otherwise it is offered to the peer's next call.
pub(crate) fn adopt_restored_udp<R: Ratchet>(
    map: Arc<RwLock<HashMap<u64, Connection<R>>>>,
    cid: u64,
    peer_cid: u64,
    of: crate::kernel::media::OfConnection,
    mut restored: UnboundedReceiver<UdpChannel<R>>,
) {
    crate::telemetry::span::spawn_in_span(
        crate::telemetry::span::peer_span(cid, peer_cid),
        async move {
            while let Some(channel) = restored.recv().await {
                // The channel names its own connection; one that names none is taken as of
                // the connection it was restored on.
                let of = channel.connection_id().or(of);
                let adopted = map
                    .write()
                    .get_mut(&cid)
                    .is_some_and(|conn| conn.offer_restored_udp(peer_cid, of, channel));
                if !adopted {
                    warn!(target: "citadel", "[PeerPath] {cid}: a restored UDP channel for {peer_cid} on connection {of:?} was not taken (the peer is reached by another connection or is gone, or an open already took one)");
                }
            }
        },
    );
}

/// What the SDK knows of the current route besides its kind, read when its change is reported.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct RouteFacts {
    pub(crate) relay: Option<RelayReport>,
    pub(crate) rtt_ms: Option<u32>,
    /// The volunteer forwarding a PeerRelay route.
    pub(crate) via: Option<u64>,
}

impl RouteFacts {
    /// The cell records these before it publishes the change being reported.
    pub(crate) fn of(cell: &P2pPathCell) -> Self {
        Self {
            relay: cell.relay().map(relay_report),
            rtt_ms: cell
                .smoothed_rtt()
                .map(|rtt| u32::try_from(rtt.as_millis()).unwrap_or(u32::MAX)),
            via: cell.volunteer_via(),
        }
    }
}

/// The notification for `status`, or `None` once the connection has closed (its end is reported
/// by the disconnect path, not as a path). A relay is named only on a TURN path.
pub(crate) fn notification(
    cid: u64,
    peer_cid: u64,
    status: P2pPathStatus,
    facts: RouteFacts,
) -> Option<InternalServiceResponse> {
    if status.closed {
        return None;
    }
    let on_turn = status.path == citadel_sdk::prelude::P2pPath::Turn;
    Some(InternalServiceResponse::PeerPathChangedNotification(
        PeerPathChangedNotification {
            cid,
            peer_cid,
            path: path_report(status.path),
            upgrading: status.upgrading,
            request_id: None,
            relayed_both: on_turn && status.relayed_both,
            relay: facts.relay.filter(|_| on_turn),
            rtt_ms: facts.rtt_ms,
            via: facts
                .via
                .filter(|_| status.path == citadel_sdk::prelude::P2pPath::PeerRelay),
        },
    ))
}

#[cfg(test)]
#[path = "peer_path_tests.rs"]
mod tests;
