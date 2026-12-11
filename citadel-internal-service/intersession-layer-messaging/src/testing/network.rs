//! An in-process transport: every peer is a channel in one shared map.

use crate::{
    InboundFrame, MessageMetadata, NetworkError, OutboundFrame, Payload, UnderlyingSessionTransport,
};
use async_trait::async_trait;
use citadel_io::tokio::sync::{Mutex, RwLock};
use itertools::Itertools;
use std::collections::HashMap;
use std::sync::Arc;

pub struct InMemoryNetwork<M: MessageMetadata> {
    pub(crate) messages: InMemoryMessageQueue<M::PeerId, M>,
    pub(crate) my_rx: Arc<Mutex<citadel_io::tokio::sync::mpsc::UnboundedReceiver<InboundFrame<M>>>>,
    my_id: M::PeerId,
    /// How many times `next_message` has resolved to None, i.e. been polled on a
    /// closed transport. A caller that treats close as terminal reads 1; one that
    /// spins reads whatever it managed before the test looked.
    closed_polls: Arc<std::sync::atomic::AtomicUsize>,
}

pub type InMemoryMessageQueue<PeerId, M> =
    Arc<RwLock<HashMap<PeerId, citadel_io::tokio::sync::mpsc::UnboundedSender<InboundFrame<M>>>>>;

impl<M: MessageMetadata> Clone for InMemoryNetwork<M> {
    fn clone(&self) -> Self {
        Self {
            messages: self.messages.clone(),
            my_rx: self.my_rx.clone(),
            my_id: self.my_id,
            closed_polls: self.closed_polls.clone(),
        }
    }
}

impl<M: MessageMetadata> Default for InMemoryNetwork<M> {
    fn default() -> Self {
        let (_tx, rx) = citadel_io::tokio::sync::mpsc::unbounded_channel();
        Self {
            messages: Arc::new(RwLock::new(Default::default())),
            my_rx: Arc::new(Mutex::new(rx)),
            my_id: M::PeerId::default(),
            closed_polls: Arc::new(std::sync::atomic::AtomicUsize::new(0)),
        }
    }
}

impl<M: MessageMetadata> InMemoryNetwork<M> {
    pub fn new() -> Self {
        Self::default()
    }

    pub async fn add_peer(&self, id: M::PeerId) -> Self {
        let (tx, rx) = citadel_io::tokio::sync::mpsc::unbounded_channel();
        self.messages.write().await.insert(id, tx);
        Self {
            messages: self.messages.clone(),
            my_rx: Arc::new(Mutex::new(rx)),
            my_id: id,
            closed_polls: self.closed_polls.clone(),
        }
    }

    /// Drop a peer's sender, closing the receiver that peer is listening on.
    ///
    /// The transport's senders live in a shared map, so dropping a returned
    /// `InMemoryNetwork` handle closes nothing — every clone, including the one
    /// inside an ILM, keeps the map alive. This is the only way a test can put
    /// the transport into the state production reaches on `close_connection()`,
    /// where `next_message()` is `Ready(None)` on every poll.
    pub async fn disconnect_peer(&self, id: M::PeerId) {
        self.messages.write().await.remove(&id);
    }

    /// How many times this transport has been polled after closing.
    pub fn closed_polls(&self) -> usize {
        self.closed_polls.load(std::sync::atomic::Ordering::Relaxed)
    }

    /// Deliver `message` to `id` exactly as a legacy peer would frame it.
    pub async fn send_to_peer(
        &self,
        id: M::PeerId,
        message: Payload<M>,
    ) -> Result<(), NetworkError<OutboundFrame<M>>> {
        self.deliver_frame(id, OutboundFrame::legacy(message)).await
    }

    async fn deliver_frame(
        &self,
        id: M::PeerId,
        frame: OutboundFrame<M>,
    ) -> Result<(), NetworkError<OutboundFrame<M>>> {
        if let Some(tx) = self.messages.read().await.get(&id) {
            tx.send(InboundFrame::delivered(frame))
                .map_err(|err| NetworkError::SendFailed {
                    reason: err.to_string(),
                    message: OutboundFrame::legacy(err.0.payload),
                })
        } else {
            Err(NetworkError::ConnectionError("Peer not found".into()))
        }
    }
}

#[async_trait]
impl<M: MessageMetadata> UnderlyingSessionTransport for InMemoryNetwork<M> {
    type Message = M;

    async fn next_message(&self) -> Option<InboundFrame<Self::Message>> {
        let next = self.my_rx.lock().await.recv().await;
        if next.is_none() {
            self.closed_polls
                .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        }
        next
    }

    async fn send_message(
        &self,
        frame: OutboundFrame<Self::Message>,
    ) -> Result<(), NetworkError<OutboundFrame<M>>> {
        let peer_id = frame.payload.destination_id();
        self.deliver_frame(peer_id, frame).await
    }

    async fn connected_peers(&self) -> Vec<<Self::Message as MessageMetadata>::PeerId> {
        self.messages
            .read()
            .await
            .keys()
            .cloned()
            .sorted()
            .collect()
    }

    fn local_id(&self) -> <Self::Message as MessageMetadata>::PeerId {
        self.my_id
    }
}
