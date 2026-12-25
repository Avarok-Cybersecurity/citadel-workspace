//! Points where a test can hold the agent, to force an ordering the network produces only
//! sometimes. Compiled only with the `test-seams` feature, which only the test crate's
//! dependency turns on: a shipped agent has neither the hooks nor the field that holds them.

use crate::kernel::handover::THIS_AGENT;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::LeaseHolder;
use citadel_sdk::prelude::{P2pPathStatus, Ratchet};
use futures::future::BoxFuture;
use futures::FutureExt;
use std::sync::Arc;
use tokio::sync::watch;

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
