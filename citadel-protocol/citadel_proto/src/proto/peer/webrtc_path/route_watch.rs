//! The path a WebRTC route is on, read again for as long as the route lives. ICE nominates the
//! first pair of addresses that answers, often a relay's, and moves to a better one moments
//! later. Found live: a call shown on TURN, and counted there, whose media all went directly.

use std::io;

use citadel_io::time::{timeout, Duration};
use citadel_wire::udp_traversal::turn_relay::RelayChoice;
use citadel_wire::udp_traversal::webrtc_types::RtcRoute;

use super::end::WebRtcEnd;
use crate::proto::peer::p2p_path::P2pRoute;
use crate::proto::traffic::meter::RouteMeter;

/// The end under a route, and what its streams are counted on.
pub(super) struct RouteWatch<E> {
    pub(super) end: E,
    /// Only a relay may carry this route.
    pub(super) relay_only: bool,
    pub(super) meter: RouteMeter,
    pub(super) on: P2pRoute,
}

impl<E: WebRtcEnd> RouteWatch<E> {
    /// The path the route has moved to since the last look, and the relay this end sends
    /// through; `None` while it is where it was, or cannot be told within `patience`. An error
    /// says the route must not be used.
    pub(super) async fn moved(
        &mut self,
        patience: Duration,
    ) -> io::Result<Option<(P2pRoute, RelayChoice)>> {
        let reading = read(&mut self.end, self.relay_only);
        let Ok(on) = timeout(patience, reading).await else {
            return Ok(None);
        };
        let Some(on) = on?.filter(|on| *on != self.on) else {
            return Ok(None);
        };
        let relay = relay_of(&mut self.end, on).await;
        log::info!(target: "citadel", "[WebRTC P2P] ICE moved the route from {:?} to {on:?}", self.on);
        self.on = on;
        self.meter.moved(on);
        Ok(Some((on, relay)))
    }
}

/// The route under a connected end; `None` when its host cannot say. A relay-only exchange that
/// came out direct is refused: its host did not honour the rule, and the path must not be used.
pub(super) async fn read<E: WebRtcEnd>(
    end: &mut E,
    relay_only: bool,
) -> io::Result<Option<P2pRoute>> {
    match end.route().await {
        Ok(RtcRoute::Relayed { both }) => Ok(Some(P2pRoute::Turn { relayed_both: both })),
        Ok(RtcRoute::Direct) if relay_only => Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "the connection is direct although only a relay was allowed",
        )),
        Ok(RtcRoute::Direct) => Ok(Some(P2pRoute::Direct)),
        Err(err) => {
            log::debug!(target: "citadel", "[WebRTC P2P] the route is unknown: {err}");
            Ok(None)
        }
    }
}

/// The relay this end sends through on `route`; empty off a relay.
pub(super) async fn relay_of<E: WebRtcEnd>(end: &mut E, route: P2pRoute) -> RelayChoice {
    match route {
        P2pRoute::Turn { .. } => end.relay().await,
        _ => RelayChoice::default(),
    }
}

#[cfg(test)]
#[path = "route_watch_tests.rs"]
mod tests;
