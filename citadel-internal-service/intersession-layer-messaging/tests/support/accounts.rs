//! Nodes that are devices of accounts, over one in-memory network, and what they report.

use citadel_io::tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};
use intersession_layer_messaging::testing::{
    delivery_to, Address, DeviceMessage, InMemoryBackend, InMemoryNetwork, Roster, TEST_LIMITS,
};
use intersession_layer_messaging::{Backend, IlmOptions, QueueLimits, Queues, ILM};
use std::sync::Arc;
use std::time::Duration;

pub type Node<B = InMemoryBackend<DeviceMessage>> =
    ILM<DeviceMessage, B, UnboundedSender<DeviceMessage>, InMemoryNetwork<DeviceMessage>>;
pub type Inbox = UnboundedReceiver<DeviceMessage>;
pub type Reports = UnboundedReceiver<(u64, Vec<DeviceMessage>)>;

pub struct World {
    pub network: InMemoryNetwork<DeviceMessage>,
    pub roster: Roster,
    reports: UnboundedSender<(u64, Vec<DeviceMessage>)>,
}

impl World {
    pub fn new(roster: &[Address]) -> (Self, Reports) {
        let (reports, rx) = unbounded_channel();
        let world = Self {
            network: InMemoryNetwork::new(),
            roster: Roster::of(roster),
            reports,
        };
        (world, rx)
    }

    /// `device` on the network over `store`, and what its application is handed.
    pub async fn node<B>(&self, device: Address, store: &B) -> (Node<B>, Inbox)
    where
        B: Backend<DeviceMessage> + Clone + Send + Sync + 'static,
    {
        self.node_limited(device, store, TEST_LIMITS).await
    }

    /// `node`, with queue caps of its own.
    pub async fn node_limited<B>(
        &self,
        device: Address,
        store: &B,
        limits: QueueLimits,
    ) -> (Node<B>, Inbox)
    where
        B: Backend<DeviceMessage> + Clone + Send + Sync + 'static,
    {
        let (app, inbox) = unbounded_channel();
        let queues = Queues {
            limits,
            on_acknowledged: Arc::new(self.reports.clone()),
            delivery: delivery_to(Arc::new(self.roster.clone())),
            numbering: Default::default(),
        };
        let node = ILM::new(
            store.clone(),
            app,
            self.network.add_peer(device).await,
            IlmOptions::LEGACY,
            queues,
        )
        .await
        .expect("a node");
        (node, inbox)
    }
}

/// Everything handed to an application within `within` of the last thing, as the bytes sent.
pub async fn drain(inbox: &mut Inbox, within: Duration) -> Vec<u8> {
    let mut got = Vec::new();
    while let Ok(Some(m)) = citadel_io::tokio::time::timeout(within, inbox.recv()).await {
        got.extend_from_slice(&m.contents);
    }
    got
}

/// The first `n` messages handed to an application within `within`, as the bytes sent, then
/// anything more that arrives within `QUIET_AFTER` (a duplicate).
pub async fn receive(inbox: &mut Inbox, n: usize, within: Duration) -> Vec<u8> {
    let mut got = Vec::new();
    let deadline = citadel_io::tokio::time::Instant::now() + within;
    while got.len() < n {
        match citadel_io::tokio::time::timeout_at(deadline, inbox.recv()).await {
            Ok(Some(m)) => got.extend_from_slice(&m.contents),
            _ => return got,
        }
    }
    got.extend(drain(inbox, QUIET_AFTER).await);
    got
}

/// How long a test listens for something that should not come.
pub const QUIET_AFTER: Duration = Duration::from_millis(750);

/// Waits up to `within` for `n` deliveries to be reported, and returns all reported.
pub async fn delivered_n(reports: &mut Reports, n: usize, within: Duration) -> Vec<(u64, u8)> {
    let mut got = Vec::new();
    let deadline = citadel_io::tokio::time::Instant::now() + within;
    while got.len() < n {
        match citadel_io::tokio::time::timeout_at(deadline, reports.recv()).await {
            Ok(Some((account, messages))) => messages
                .iter()
                .for_each(|m| got.extend(m.contents.iter().map(|b| (account, *b)))),
            _ => break,
        }
    }
    got.sort_unstable();
    got
}

/// The bytes of every message reported delivered so far, and to which account.
pub fn delivered(reports: &mut Reports) -> Vec<(u64, u8)> {
    let mut got = Vec::new();
    while let Ok((account, messages)) = reports.try_recv() {
        messages
            .iter()
            .for_each(|m| got.extend(m.contents.iter().map(|b| (account, *b))));
    }
    got
}

pub async fn queued(store: &InMemoryBackend<DeviceMessage>) -> usize {
    store.get_pending_outbound().await.expect("read").len()
}

/// Waits up to `within` for `store`'s outbound queue to empty.
pub async fn empties(store: &InMemoryBackend<DeviceMessage>, within: Duration) -> bool {
    super::eventually(within, || async { queued(store).await == 0 }).await
}
