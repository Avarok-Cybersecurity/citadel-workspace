//! What a P2P connection keeps for its path work to begin anew when it resumes by proof
//! (`link::p2p::resumed_path`).

use super::StateContainerInner;
use crate::proto::link::p2p::path_work::PathFacts;
#[cfg(not(target_family = "wasm"))]
use crate::proto::outbound_sender::OutboundPrimaryStreamSender;
use crate::proto::peer::hole_punch_compat_sink_stream::ReliableOrderedCompatStream;
#[cfg(not(target_family = "wasm"))]
use crate::proto::peer::{
    hole_punch_compat_sink_stream::CompatStreamKey, p2p_path::CampaignEndGuard,
};
#[cfg(not(target_family = "wasm"))]
use crate::proto::remote::Ticket;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::tokio::sync::oneshot;

#[cfg_attr(target_family = "wasm", allow(dead_code))]
pub(crate) struct NextPath<R: Ratchet> {
    facts: PathFacts<R>,
    /// The coordination stream a resume under way opened, until its path work begins.
    stream: Option<ReliableOrderedCompatStream<R>>,
    /// Ends the path work begun by the last resume when dropped, as it is with the connection.
    running: Option<oneshot::Sender<()>>,
}

#[cfg(not(target_family = "wasm"))]
impl<R: Ratchet> NextPath<R> {
    /// Ends what is bound to the session the connection leaves.
    pub(super) fn detach(&mut self) {
        self.stream = None;
        self.running = None;
    }
}

/// Everything a resumed connection's path work begins with.
#[cfg(not(target_family = "wasm"))]
pub(crate) struct ResumedPath<R: Ratchet> {
    pub(crate) facts: PathFacts<R>,
    pub(crate) connection_id: Ticket,
    pub(crate) stream: ReliableOrderedCompatStream<R>,
    pub(crate) cancel_rx: oneshot::Receiver<()>,
    pub(crate) guard: CampaignEndGuard,
}

impl<R: Ratchet> StateContainerInner<R> {
    /// Keeps `facts` with the connection to `peer_cid`.
    pub(crate) fn keep_path_facts(&mut self, peer_cid: u64, facts: &PathFacts<R>) {
        let vconn = self.active_virtual_connections.get_mut(&peer_cid);
        if let Some(endpoint) = vconn.and_then(|vconn| vconn.endpoint_container.as_mut()) {
            endpoint.next_path = Some(Box::new(NextPath {
                facts: facts.clone(),
                stream: None,
                running: None,
            }));
        }
    }
}

#[cfg(not(target_family = "wasm"))]
impl<R: Ratchet> StateContainerInner<R> {
    /// The connection with `peer_cid` is resuming: the path work it had ends, with the direct
    /// route that led to the peer's ended session, and its next coordination stream opens on
    /// `to_server`, so what the peer sends on its own finds it.
    pub(crate) fn open_next_path(&mut self, peer_cid: u64, to_server: OutboundPrimaryStreamSender) {
        if let Some(kem) = self.peer_kem_states.get_mut(&peer_cid) {
            drop(kem.hole_punch_cancel_tx.take());
        }
        let _ = self.cut_direct_route(peer_cid);
        let Ok(endpoint) = self.get_endpoint_container(peer_cid) else {
            return;
        };
        let key = CompatStreamKey::Live(endpoint.ratchet_manager.session_crypto_state().clone());
        let Some(level) = endpoint
            .next_path
            .as_ref()
            .map(|next| next.facts.endpoint_ratchet.get_default_security_level())
        else {
            return;
        };
        let stream = ReliableOrderedCompatStream::new(to_server, self, peer_cid, key, level);
        if let Some(next) = self.next_path_mut(peer_cid) {
            next.running = None;
            next.stream = Some(stream);
        }
    }

    /// The connection with `peer_cid` resumed: what its path work begins with, once per
    /// [`Self::open_next_path`].
    pub(crate) fn take_next_path(&mut self, peer_cid: u64) -> Option<ResumedPath<R>> {
        let vconn = self.active_virtual_connections.get_mut(&peer_cid)?;
        let connection_id = vconn.p2p_connection_id;
        let endpoint = vconn.endpoint_container.as_mut()?;
        let next = endpoint.next_path.as_mut()?;
        let stream = next.stream.take()?;
        let (running, cancel_rx) = oneshot::channel();
        next.running = Some(running);
        Some(ResumedPath {
            facts: next.facts.clone(),
            connection_id,
            stream,
            cancel_rx,
            guard: CampaignEndGuard::start(endpoint.p2p_path.clone()),
        })
    }

    fn next_path_mut(&mut self, peer_cid: u64) -> Option<&mut NextPath<R>> {
        let vconn = self.active_virtual_connections.get_mut(&peer_cid)?;
        vconn.endpoint_container.as_mut()?.next_path.as_deref_mut()
    }
}
