//! A node's handle on the transports that can follow it to a new local address.
//!
//! Every client-role QUIC endpoint the node opens (a C2S QUIC connection, the dialing side of a
//! direct P2P path, and the dialing side of a TURN path that sends plain UDP to the peer's relay)
//! is tracked here, and [`LocalRebinder::rebind_local`] moves each one the change touched to a fresh
//! socket, so the connections on it migrate without a new handshake (`citadel_wire::quic_rebind`).
//!
//! It is also where the node learns which of its paths a change of the network touched: every path
//! in use holds a [`Foothold`], and what cannot migrate in place follows its foothold's loss by
//! opening another path first (`link::swap_run`, `link::p2p::follow`).
//!
//! Not tracked, because they cannot migrate this way: QUIC listeners (only a QUIC client can
//! change address), a dialer that sends through its own TURN allocation (the allocation itself is
//! bound to the old address), TCP/TLS/WebSocket transports, and the raw hole-punched UDP socket.
//!
//! Local only: nothing new crosses the wire, so no protocol version gates it.

use crate::error::NetworkError;
use citadel_io::egress_use::Use;
use citadel_io::tokio::sync::watch;
#[cfg(not(target_family = "wasm"))]
use citadel_wire::foothold::{Foothold, Footholds, OsRoutes, RouteTable};
use citadel_wire::quic_rebind::RebindReport;
use futures::FutureExt;

/// Resolves once the network a path was opened on is left; may be polled again after.
pub(crate) type LeftBehind = futures::future::Shared<futures::future::BoxFuture<'static, ()>>;

/// The host's word that the network may have changed, for whatever keeps a path: a reason to look
/// whether the path still answers, never proof that it does not.
#[derive(Clone)]
pub(crate) struct Doubts(watch::Sender<()>);

impl Doubts {
    fn new() -> Self {
        Self(watch::channel(()).0)
    }

    fn raise(&self) {
        self.0.send_replace(());
    }
}

#[derive(Clone)]
pub struct LocalRebinder {
    doubts: Doubts,
    #[cfg(not(target_family = "wasm"))]
    footholds: Footholds,
    #[cfg(not(target_family = "wasm"))]
    quic: citadel_wire::quic_rebind::LiveQuicEndpoints,
}

impl LocalRebinder {
    #[cfg(not(target_family = "wasm"))]
    #[allow(clippy::new_without_default)]
    pub fn new() -> Self {
        Self::over(std::sync::Arc::new(OsRoutes))
    }

    #[cfg(target_family = "wasm")]
    #[allow(clippy::new_without_default)]
    pub fn new() -> Self {
        Self {
            doubts: Doubts::new(),
        }
    }

    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn over(routes: std::sync::Arc<dyn RouteTable>) -> Self {
        let footholds = Footholds::new(routes);
        Self {
            quic: citadel_wire::quic_rebind::LiveQuicEndpoints::new(footholds.clone()),
            footholds,
            doubts: Doubts::new(),
        }
    }

    /// The foothold of a path to `remote`, for `what`, that opens now, told by [`Self::rebind_local`] when a
    /// change of the network takes it.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn foothold(
        &self,
        remote: std::net::SocketAddr,
        what: Option<Use>,
    ) -> std::sync::Arc<Foothold> {
        self.footholds.take(remote, what)
    }

    /// Resolves once a change of the network takes the way this node sends to `remote` now, for
    /// `what`.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn left_behind(
        &self,
        remote: std::net::SocketAddr,
        what: Option<Use>,
    ) -> LeftBehind {
        let foothold = self.foothold(remote, what);
        async move { foothold.lost().await }.boxed().shared()
    }

    /// Never: a browser's transports follow the network themselves.
    #[cfg(target_family = "wasm")]
    pub(crate) fn left_behind(
        &self,
        _remote: std::net::SocketAddr,
        _what: Option<Use>,
    ) -> LeftBehind {
        std::future::pending().boxed().shared()
    }

    /// Tracks the endpoint of an established client-role QUIC connection to `remote`, for `what`.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn track_quic_client(
        &self,
        endpoint: citadel_wire::exports::Endpoint,
        remote: std::net::SocketAddr,
        what: Option<Use>,
    ) {
        self.quic.track(endpoint, remote, what)
    }

    /// Finds which paths in use the network's change touched, and moves every tracked endpoint
    /// among them to a fresh socket on the current local address; what the change did not touch
    /// stays as it is. A failure to move one endpoint is reported in the result, not hidden; it
    /// keeps its old socket.
    #[cfg(not(target_family = "wasm"))]
    pub fn rebind_local(&self) -> Result<RebindReport, NetworkError> {
        let report = self.quic.rebind_moved();
        self.doubts.raise();
        Ok(report)
    }

    /// A browser node's transports belong to the browser and none is moved from here; every path
    /// is looked at.
    #[cfg(target_family = "wasm")]
    pub fn rebind_local(&self) -> Result<RebindReport, NetworkError> {
        self.doubts.raise();
        Ok(RebindReport::empty())
    }

    /// Hears, from now on, each time the host says that the network may have changed.
    pub(crate) fn doubts(&self) -> watch::Receiver<()> {
        self.doubts.0.subscribe()
    }
}
