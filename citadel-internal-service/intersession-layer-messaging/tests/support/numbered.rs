//! Nodes whose messages are numbered from the clock, as the agent's are, and whose stores can be
//! copied as another agent of the same computer copies them.

use intersession_layer_messaging::testing::{test_queues, InMemoryBackend, InMemoryNetwork};
use intersession_layer_messaging::{
    platform_timestamp_micros, Backend, IlmOptions, MessageMetadata, UnderlyingSessionTransport,
    ILM, STORE_IS_BEHIND,
};
use serde::{Deserialize, Serialize};
use std::time::Duration;

const WITHIN: Duration = Duration::from_secs(8);

/// Numbered from the clock, as the agent's messages are: what a fresh numbering rests on.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Said {
    pub from: u64,
    pub to: u64,
    pub id: u64,
    pub what: Vec<u8>,
}

impl MessageMetadata for Said {
    type PeerId = u64;
    type MessageId = u64;
    type Contents = Vec<u8>;
    type AccountId = u64;

    fn account_of(device: &u64) -> u64 {
        *device
    }
    fn source_id(&self) -> u64 {
        self.from
    }
    fn destination_id(&self) -> u64 {
        self.to
    }
    fn message_id(&self) -> u64 {
        self.id
    }
    fn contents(&self) -> &Vec<u8> {
        &self.what
    }
    fn construct_from_parts(from: u64, to: u64, id: u64, what: impl Into<Vec<u8>>) -> Self {
        let what = what.into();
        Self { from, to, id, what }
    }
    fn initial_message_id() -> u64 {
        platform_timestamp_micros()
    }
    fn stored_peer(device: &Self::PeerId) -> Result<Vec<u8>, String> {
        intersession_layer_messaging::peer_by_serde(device)
    }
    fn peer_from_stored(bytes: &[u8]) -> Result<Self::PeerId, String> {
        intersession_layer_messaging::peer_from_serde(bytes)
    }
}

pub type Store = InMemoryBackend<Said>;
type Sender = citadel_io::tokio::sync::mpsc::UnboundedSender<Said>;

pub trait Wire: UnderlyingSessionTransport<Message = Said> + Send + Sync + 'static {}
impl<N: UnderlyingSessionTransport<Message = Said> + Send + Sync + 'static> Wire for N {}

pub struct Node<N: Wire = InMemoryNetwork<Said>> {
    pub ilm: ILM<Said, Store, Sender, N>,
    pub inbox: citadel_io::tokio::sync::mpsc::UnboundedReceiver<Said>,
}

impl Node {
    pub async fn start(network: &InMemoryNetwork<Said>, id: u64, store: &Store) -> Self {
        Self::over(network.add_peer(id).await, store).await
    }
}

impl<N: Wire> Node<N> {
    pub async fn over(wire: N, store: &Store) -> Self {
        let (app, inbox) = citadel_io::tokio::sync::mpsc::unbounded_channel();
        let (store, options) = (store.clone(), IlmOptions::LEGACY);
        let ilm = ILM::new(store, app, wire, options, test_queues());
        let ilm = ilm.await.expect("a node");
        Self { ilm, inbox }
    }

    pub async fn says(&self, to: u64, what: &[u8]) {
        self.ilm.send_to(to, what.to_vec()).await.expect("queued");
    }

    pub async fn hears(&mut self, what: &[u8]) {
        let heard = citadel_io::tokio::time::timeout(WITHIN, self.inbox.recv()).await;
        let heard = heard.unwrap_or_else(|_| panic!("never heard {what:?}"));
        assert_eq!(heard.expect("open").what, what);
    }

    pub async fn hears_nothing_more(&mut self) {
        let more = citadel_io::tokio::time::timeout(Duration::from_secs(2), self.inbox.recv());
        assert!(more.await.is_err(), "something was delivered twice");
    }
}

pub async fn retired(store: &Store) {
    for _ in 0..100 {
        if store.get_pending_outbound().await.expect("read").is_empty() {
            return;
        }
        citadel_io::tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("what was said was never acknowledged");
}

/// The store as the other agent copied it, marked as taken over.
pub async fn copied(store: &Store) -> Store {
    let copy = store.copy().await;
    copy.store_value(STORE_IS_BEHIND, &[1]).await.expect("mark");
    copy
}
