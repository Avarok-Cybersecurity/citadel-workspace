//! What a P2P connection carries and on which route: its byte counters, its class gates, and
//! the route changes that attach, fall back, pause and close it.

use super::*;
use citadel_wire::udp_traversal::turn_relay::RelayChoice;

impl P2pRoute {
    /// The path this route is on.
    pub(crate) fn path(self) -> P2pPath {
        match self {
            P2pRoute::Direct => P2pPath::Direct,
            P2pRoute::Turn { .. } => P2pPath::Turn,
            P2pRoute::PeerRelay => P2pPath::PeerRelay,
        }
    }
}

impl P2pPathCell {
    /// The bytes this connection has sent and received on each path so far, across every route
    /// it has had. Monotonic.
    pub fn bytes(&self) -> PathBytesSnapshot {
        self.0.bytes.snapshot()
    }

    /// Which classes of traffic each path of this connection may carry.
    pub fn class_gates(&self) -> super::super::class_gates::ClassGates {
        *self.0.gates.borrow()
    }

    /// The path `class` takes right now.
    pub fn path_of(&self, class: citadel_types::proto::PathClass) -> P2pPath {
        let on_relay = class == citadel_types::proto::PathClass::File
            && self.0.files_on_relay.load(Ordering::SeqCst);
        match on_relay {
            true => P2pPath::ServerRelay,
            false => self.get(),
        }
    }

    pub(crate) fn keep_files_on_relay(&self) {
        self.0.files_on_relay.store(true, Ordering::SeqCst);
    }

    /// Whether the path `class` takes right now may carry it.
    pub fn permits(&self, class: citadel_types::proto::PathClass) -> bool {
        self.class_gates().permits(self.path_of(class), class)
    }

    /// `Ok` when the current path may carry `class`, else the typed refusal.
    pub fn check(&self, class: citadel_types::proto::PathClass) -> Result<(), NetworkError> {
        let path = self.path_of(class);
        if self.class_gates().permits(path, class) {
            Ok(())
        } else {
            Err(error!(
                ErrorCode::PathClassDenied,
                format!("{class:?}"),
                format!("{path:?}")
            ))
        }
    }

    pub(crate) fn set_gates(&self, gates: super::super::class_gates::ClassGates) {
        let _ = self.0.gates.send_replace(gates);
    }

    pub(crate) fn byte_counters(&self) -> &Arc<PathBytes> {
        &self.0.bytes
    }

    pub(crate) fn record_outcome(&self, outcome: PathAttemptOutcome) {
        self.0.outcomes.send_replace(Some(outcome));
    }

    /// Resolves `Ok` with the path once traffic runs over a P2P connection (hole-punched
    /// [`P2pPath::Direct`], or [`P2pPath::Turn`] when a TURN config was supplied), and `Err` once
    /// the background campaign has ended without one: every attempt failed, the NATs are
    /// incompatible and no TURN config was supplied, or the connection closed. It has no timeout
    /// of its own; it follows the campaign. After a P2P path is lost the connection falls back to
    /// the server relay and a bounded retry is scheduled, so a new call waits for that retry.
    pub fn ensure_direct(
        &self,
    ) -> impl std::future::Future<Output = Result<P2pPath, NetworkError>> + Send + 'static {
        let mut rx = self.subscribe();
        async move {
            loop {
                let status = *rx.borrow_and_update();
                if status.is_p2p() {
                    return Ok(status.path);
                }
                if status.closed {
                    return Err(error!(
                        ErrorCode::P2pDirectPathUnavailable,
                        "the connection closed"
                    ));
                }
                if !status.upgrading {
                    return Err(error!(
                        ErrorCode::P2pDirectPathUnavailable,
                        "the background P2P campaign ended without one"
                    ));
                }
                if rx.changed().await.is_err() {
                    return Err(error!(
                        ErrorCode::P2pDirectPathUnavailable,
                        "the connection closed"
                    ));
                }
            }
        }
    }

    #[cfg(test)]
    pub(crate) fn set(&self, route: P2pRoute) {
        self.set_attached(route, super::super::p2p_path_quality::RouteQuality::UNKNOWN);
    }

    /// [`Self::set`], for a route through `relay` and carried by a WebRTC data channel when
    /// `webrtc`: called by whatever makes the route the connection's, from the route itself
    /// (`DirectP2PRemote`). Recorded before the change is published, as below.
    pub(crate) fn set_carried(&self, route: P2pRoute, webrtc: bool, relay: RelayChoice) {
        let quality = super::super::p2p_path_quality::RouteQuality { relay, rtt: None };
        self.0.quality.attach_carried(quality, webrtc);
        self.publish_route(route);
    }

    /// The current route's own connection moved onto `route`, through `relay`: ICE chose another
    /// pair of addresses under it. The route itself, and what was measured of it, stay.
    pub(crate) fn moved_under(&self, route: P2pRoute, relay: RelayChoice) {
        self.0.quality.moved_under(relay);
        self.publish_route(route);
    }

    /// [`Self::set`], with what is known of the new route. Recorded before the change is
    /// published, so a reader woken by it sees the new route's relay and round trip. Native
    /// links attach through it; a browser's WebRTC route is published by `set_carried`.
    #[cfg(any(test, not(target_family = "wasm")))]
    pub(crate) fn set_attached(
        &self,
        route: P2pRoute,
        quality: super::super::p2p_path_quality::RouteQuality,
    ) {
        self.0.quality.attach(quality);
        self.publish_route(route);
    }

    /// Publishes `route` as the connection's, its quality already recorded.
    fn publish_route(&self, route: P2pRoute) {
        let (path, relayed_both) = match route {
            P2pRoute::Direct => (P2pPath::Direct, false),
            P2pRoute::Turn { relayed_both } => (P2pPath::Turn, relayed_both),
            P2pRoute::PeerRelay => (P2pPath::PeerRelay, false),
        };
        self.publish(|_, status| {
            if !status.closed {
                status.path = path;
                status.relayed_both = relayed_both;
                status.upgrading = false;
            }
        });
    }

    /// The P2P connection was lost: traffic is back on the server relay, and the campaign (if it
    /// is still alive) decides whether to try again.
    pub(crate) fn fall_back_to_server_relay(&self) {
        self.let_go_of_the_leg();
        self.0
            .quality
            .attach(super::super::p2p_path_quality::RouteQuality::UNKNOWN);
        self.publish(|shared, status| {
            status.path = P2pPath::ServerRelay;
            status.relayed_both = false;
            status.upgrading = shared.campaign_alive.load(Ordering::Acquire) && !status.closed;
        });
    }

    /// The volunteer leg held the route that ended: it holds none until the next one attaches.
    fn let_go_of_the_leg(&self) {
        if let Some(link) = self.volunteer_slot().link.lock().as_ref() {
            link.no_route();
        }
    }

    /// The campaign gave up upgrading (its retry budget is spent) but may still be alive.
    pub(crate) fn stop_upgrading(&self) {
        self.publish(|_, status| status.upgrading = false);
    }

    /// The campaign is about to retry after a fall-back.
    pub(crate) fn resume_upgrading(&self) {
        self.publish(|shared, status| {
            status.upgrading = shared.campaign_alive.load(Ordering::Acquire) && !status.closed;
        });
    }

    /// The virtual connection is gone: no path, and nothing will upgrade it.
    pub(crate) fn close(&self) {
        self.let_go_of_the_leg();
        self.publish(|_, status| {
            status.closed = true;
            status.path = P2pPath::ServerRelay;
            status.relayed_both = false;
            status.upgrading = false;
        });
    }

    pub(crate) fn is_closed(&self) -> bool {
        self.0.status.borrow().closed
    }

    pub(crate) fn campaign_alive(&self) -> bool {
        self.0.campaign_alive.load(Ordering::Acquire)
    }

    pub(crate) fn rearm(&self) -> &super::super::p2p_rearm::RearmSlot {
        &self.0.rearm
    }

    pub(crate) fn release_slot(&self) -> &Arc<super::super::p2p_release::ReleaseSlot> {
        &self.0.release
    }
}
