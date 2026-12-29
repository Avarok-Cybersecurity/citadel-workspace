//! Points where a test can hold the agent, to force an ordering the network produces only
//! sometimes. Compiled only with the `test-seams` feature, which only the test crate's
//! dependency turns on: a shipped agent has neither the hooks nor the field that holds them.

use crate::kernel::handover::THIS_AGENT;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::LeaseHolder;
use citadel_proto::prelude::NegotiationLane;
use citadel_sdk::prelude::{P2pPathStatus, Ratchet};
use futures::future::BoxFuture;
use futures::FutureExt;
use std::sync::Arc;
use tokio::sync::watch;

#[cfg(feature = "vpn")]
mod vpn;

/// Whether session `cid`'s protocol holds a live connection to `peer_cid`: what the SDK knows,
/// which the agent's own records learn of later.
pub type InProtocol = Arc<dyn Fn(u64, u64) -> BoxFuture<'static, bool> + Send + Sync>;

/// Held by a dial (`requests/peer/dial.rs`) after its boundary check found no connection to
/// the peer, and before its PeerConnect is posted.
pub trait DialSeam: Send + Sync + 'static {
    fn before_post(
        &self,
        cid: u64,
        peer_cid: u64,
        in_protocol: InProtocol,
    ) -> BoxFuture<'static, ()>;

    /// Held by a dial that connected, after its connection is set up and before its
    /// `PeerConnectSuccess` leaves `dial`; `path` follows the connection's path.
    fn before_answer(
        &self,
        cid: u64,
        peer_cid: u64,
        path: watch::Receiver<P2pPathStatus>,
    ) -> BoxFuture<'static, ()>;
}

#[derive(Clone, Default)]
pub(crate) struct Seams {
    dial: Option<Arc<dyn DialSeam>>,
    #[cfg(feature = "vpn")]
    vpn_helper: Option<std::path::PathBuf>,
    #[cfg(feature = "vpn")]
    vpn_line:
        Option<std::sync::Arc<dyn Fn() -> Box<dyn citadel_sdk::vpn::ExitEgress> + Send + Sync>>,
    #[cfg(feature = "vpn")]
    recorded_machine: bool,
    #[cfg(feature = "vpn")]
    vpn_slept: std::sync::Arc<parking_lot::Mutex<std::time::Duration>>,
    plays_the_browser: bool,
}

impl Seams {
    /// The agent this one is when it is asked for its accounts.
    pub(crate) fn giver(&self) -> LeaseHolder {
        match self.plays_the_browser {
            true => LeaseHolder::InPageAgent,
            false => THIS_AGENT,
        }
    }
}

impl Seams {
    pub(crate) async fn before_dial_post<T: IOInterface + Sync, R: Ratchet>(
        &self,
        this: &CitadelWorkspaceService<T, R>,
        cid: u64,
        peer_cid: u64,
    ) {
        let Some(seam) = &self.dial else {
            return;
        };
        let service = this.clone();
        let in_protocol: InProtocol = Arc::new(move |cid, peer_cid| {
            let service = service.clone();
            async move {
                service
                    .client_or_peer_in_protocol(cid, Some(peer_cid))
                    .await
                    .unwrap_or(false)
            }
            .boxed()
        });
        seam.before_post(cid, peer_cid, in_protocol).await;
    }
}

impl Seams {
    pub(crate) async fn before_dial_answer(
        &self,
        cid: u64,
        peer_cid: u64,
        path: watch::Receiver<P2pPathStatus>,
    ) {
        if let Some(seam) = &self.dial {
            seam.before_answer(cid, peer_cid, path).await;
        }
    }
}

impl<T, R: Ratchet> CitadelWorkspaceService<T, R> {
    /// The lane session `cid`'s client-server link said its Hello on (kernel/negotiation.rs).
    pub fn server_lane_of(&self, cid: u64) -> Option<NegotiationLane<R>> {
        let sessions = self.server_connection_map.read();
        sessions.get(&cid)?.hellos.server_lane().cloned()
    }

    /// The path policy session `cid` holds from its server (kernel/datagram_pair_io).
    pub fn server_policy_of(&self, cid: u64) -> Option<citadel_sdk::prelude::PathPolicy> {
        let sessions = self.server_connection_map.read();
        sessions.get(&cid)?.server_policy.clone()
    }

    /// Forgets session `cid`'s policy, as a link from before any policy would have left it.
    pub fn forget_server_policy(&self, cid: u64) {
        if let Some(conn) = self.server_connection_map.write().get_mut(&cid) {
            conn.server_policy = None;
        }
    }

    /// Whether session `cid`'s channel with `peer_cid` holds an up datagram pair.
    pub fn pair_up_of(&self, cid: u64, peer_cid: u64) -> bool {
        let sessions = self.server_connection_map.read();
        sessions
            .get(&cid)
            .is_some_and(|conn| conn.hellos.pair_up(peer_cid))
    }

    /// The lane session `cid`'s channel with `peer_cid` said its Hello on.
    pub fn peer_lane_of(&self, cid: u64, peer_cid: u64) -> Option<NegotiationLane<R>> {
        let sessions = self.server_connection_map.read();
        sessions.get(&cid)?.hellos.peer_lane(peer_cid).cloned()
    }
}

impl<T, R: Ratchet> CitadelWorkspaceService<T, R> {
    /// Hold every dial at `seam` before it is posted.
    pub fn with_dial_seam(mut self, seam: Arc<dyn DialSeam>) -> Self {
        self.seams.dial = Some(seam);
        self
    }

    /// Give the accounts away when a page asks, as the browser's agent does and an installed one
    /// refuses to (kernel/handover/lend_rules.rs).
    pub fn playing_the_browser(mut self) -> Self {
        self.seams.plays_the_browser = true;
        self
    }
}
