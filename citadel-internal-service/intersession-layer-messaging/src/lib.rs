#![forbid(unsafe_code)]

use async_trait::async_trait;
use dashmap::DashMap;
use futures::{pin_mut, select, FutureExt, StreamExt};
use itertools::Itertools;
use local_delivery::LocalDelivery;
use message_tracker::MessageTracker;
use negotiation::Negotiation;
use num::traits::NumOps;
use num::Num;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fmt::{Debug, Display};
use std::hash::Hash;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::Mutex;

mod acknowledged;
mod backend;
pub mod behind;
pub mod capabilities;
pub mod compression;
pub mod delivery;
mod expiry;
mod fanout;
mod fanout_ilm;
pub mod frame;
mod frontier;
mod inbound;
pub mod local_delivery;
mod move_plan;
mod negotiation;
mod numbering;
pub mod options;
pub mod queues;
mod renumber;
mod sent_through;
mod settle;
mod skip;
mod wire_path;

pub use backend::{Backend, QueueKind, Queued};
pub use delivery::{
    Delivery, DeliveryPolicy, DeviceDirectory, EveryDevice, FirstDevice, JoinPolicy, Target,
};
pub use queues::{AckReport, QueueLimitKind, QueueLimits, QueueLimitsError, Queues};

pub use capabilities::PeerCapabilities;
pub use compression::{Codec, CodecSet, CompressionError, CompressionHint, DynamicCompression};
pub use frame::{
    CapabilityEvidence, CompressionPlan, FrameExtensions, InboundFrame, OutboundFrame,
};
pub use negotiation::{PIGGYBACK_ACK_EVERY, PIGGYBACK_ACK_WINDOW};
pub use numbering::{Numbering, RISING_KEYS};
pub use options::IlmOptions;
pub use settle::STORE_IS_BEHIND;
#[cfg(feature = "testing")]
pub mod message_tracker;
#[cfg(not(feature = "testing"))]
pub(crate) mod message_tracker;

#[cfg(feature = "testing")]
pub mod peer_backoff;
#[cfg(not(feature = "testing"))]
pub(crate) mod peer_backoff;

#[cfg(feature = "testing")]
pub mod testing;

mod recording;
#[cfg(feature = "test-seams")]
pub mod test_seams;

/// How long a stopping instance may take to save its counters. Past it the save is abandoned and
/// reported: nothing waits on it, and the next start reads the numbers off the queue.
const STOP_SAVE_LIMIT: Duration = Duration::from_secs(10);

/// How long a stopping instance waits for the deliveries the application already has to be
/// recorded and acknowledged (recording.rs). Each is one store write; one that takes longer is
/// stuck, and is left to be delivered again by the sender, as before.
const RECORDING_LIMIT: Duration = Duration::from_secs(5);
const OUTBOUND_POLL: Duration = Duration::from_millis(200);
const INBOUND_POLL: Duration = Duration::from_millis(200);

/// How outbound sends to an unreachable peer are spaced: one cycle after the
/// first failure, doubling to a ceiling of 25 cycles (about five seconds) so a
/// peer that returns is never kept waiting long even if nothing announces it.
const OUTBOUND_BACKOFF: peer_backoff::BackoffPolicy = peer_backoff::BackoffPolicy::new(1, 25);

/// Platform-agnostic async sleep function
/// - Native: Uses tokio::time::sleep
/// - WASM: Uses wasmtimer::tokio::sleep
#[cfg(not(target_arch = "wasm32"))]
async fn platform_sleep(duration: Duration) {
    tokio::time::sleep(duration).await;
}

#[cfg(target_arch = "wasm32")]
async fn platform_sleep(duration: Duration) {
    wasmtimer::tokio::sleep(duration).await;
}

/// Platform-agnostic async timeout function
/// - Native: Uses tokio::time::timeout
/// - WASM: Uses wasmtimer::tokio::timeout
#[cfg(not(target_arch = "wasm32"))]
async fn platform_timeout<F, T>(
    duration: Duration,
    future: F,
) -> Result<T, tokio::time::error::Elapsed>
where
    F: std::future::Future<Output = T>,
{
    tokio::time::timeout(duration, future).await
}

#[cfg(target_arch = "wasm32")]
async fn platform_timeout<F, T>(
    duration: Duration,
    future: F,
) -> Result<T, wasmtimer::tokio::error::Elapsed>
where
    F: std::future::Future<Output = T>,
{
    wasmtimer::tokio::timeout(duration, future).await
}

/// Runs one of the layer's own tasks: a tokio task on native; on wasm, where the transport runs
/// the host's tasks ([`UnderlyingSessionTransport::spawn`]).
#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn platform_spawn<N, F>(_transport: &N, future: F)
where
    N: UnderlyingSessionTransport,
    F: std::future::Future<Output = ()> + Send + 'static,
{
    drop(tokio::spawn(future));
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn platform_spawn<N, F>(transport: &N, future: F)
where
    N: UnderlyingSessionTransport,
    F: std::future::Future<Output = ()> + 'static,
{
    transport.spawn(Box::pin(future));
}

/// Platform-agnostic timestamp function (seconds since UNIX epoch)
/// - Native: Uses std::time::UNIX_EPOCH.elapsed()
/// - WASM: Uses js_sys::Date::now()
#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn platform_timestamp_secs() -> u64 {
    std::time::UNIX_EPOCH.elapsed().unwrap().as_secs()
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn platform_timestamp_secs() -> u64 {
    // js_sys::Date::now() returns milliseconds since epoch
    (js_sys::Date::now() / 1000.0) as u64
}

/// Milliseconds since the unix epoch: what a backend stamps a queued row with,
/// and what the queue TTLs are measured against.
pub fn platform_timestamp_millis() -> u64 {
    platform_timestamp_micros() / 1000
}

/// Microseconds since the unix epoch, for seeding a fresh id space.
///
/// Microseconds rather than seconds because the seed must land above the
/// HIGHEST id the previous incarnation ever used, not merely above where it
/// started. A session that sends N messages ends at `seed + N`, so the next
/// incarnation's seed has to clear that -- and with seconds, a thousand
/// messages in ten seconds would collide. Microseconds give the elapsed time a
/// million ticks per second to outrun the message count, and u64 holds them
/// until well past any plausible lifetime of this protocol.
pub fn platform_timestamp_micros() -> u64 {
    #[cfg(not(target_arch = "wasm32"))]
    {
        std::time::UNIX_EPOCH
            .elapsed()
            .map(|elapsed| elapsed.as_micros() as u64)
            .unwrap_or(0)
    }
    #[cfg(target_arch = "wasm32")]
    {
        // js_sys::Date::now() returns milliseconds since epoch, as an f64 that
        // is exact to the millisecond well beyond 2^53.
        (js_sys::Date::now() * 1000.0) as u64
    }
}

#[async_trait]
pub trait MessageMetadata: Debug + Send + Sync + 'static {
    type PeerId: Default
        + Display
        + Debug
        + Hash
        + Eq
        + Copy
        + Ord
        + Serialize
        + DeserializeOwned
        + Send
        + Sync
        + 'static;
    type MessageId: Num
        + NumOps
        + Eq
        + Default
        + PartialEq
        + Display
        + Debug
        + Hash
        + Ord
        + PartialOrd
        + Copy
        + Serialize
        + DeserializeOwned
        + Send
        + Sync
        + 'static;

    type Contents: Clone + Send + Sync + 'static;

    /// The account a message is addressed to: the person, whatever devices they
    /// use. A peer id names one device, each with its own stream (fanout.rs).
    type AccountId: Display
        + Debug
        + Hash
        + Eq
        + Copy
        + Ord
        + Serialize
        + DeserializeOwned
        + Send
        + Sync
        + 'static;

    /// The account `device` belongs to. No default: an id type that is the
    /// account answers with itself, and only the implementation knows which it is.
    fn account_of(device: &Self::PeerId) -> Self::AccountId;

    fn source_id(&self) -> Self::PeerId;
    fn destination_id(&self) -> Self::PeerId;
    fn message_id(&self) -> Self::MessageId;
    fn contents(&self) -> &Self::Contents;
    fn construct_from_parts(
        source_id: Self::PeerId,
        destination_id: Self::PeerId,
        message_id: Self::MessageId,
        contents: impl Into<Self::Contents>,
    ) -> Self;

    /// The id to start a fresh conversation with a peer at.
    ///
    /// Zero -- `Default::default()`, which is what this used to be implicitly --
    /// is the obvious choice and is a bug. A peer that loses its store re-mints
    /// from that value, while the RECEIVER's durable `last_delivered` frontier
    /// for that sender is still high. Every re-minted message is therefore at or
    /// below the frontier, `safe_to_ack` calls it a duplicate, it is re-ACKed
    /// and cleared, and none of them is ever delivered. Silent, permanent, and
    /// reachable by an ordinary user action: a new device, or cleared site data.
    ///
    /// An implementation must return something that does not go BACKWARDS
    /// across a lost store -- a wall-clock-derived value, for instance. See
    /// `platform_timestamp_micros` for why seconds are not enough.
    ///
    /// Returning a constant is correct only where the store cannot be lost
    /// independently of the peer's, which is true of an in-process test and of
    /// nothing else. It has no default here for exactly that reason: the safe
    /// answer depends on the deployment, and a default would pick the dangerous
    /// one for everybody.
    fn initial_message_id() -> Self::MessageId;

    /// `device` as a stored record keeps it: whole. `Serialize` is the WIRE form, which may drop
    /// what a peer cannot use -- the agent's `PeerAddress` encodes as its cid alone -- so a record
    /// written with it names a different device when read back (fanout_stored.rs). No default:
    /// whether the serde form is whole is the implementation's to say ([`peer_by_serde`]).
    fn stored_peer(device: &Self::PeerId) -> Result<Vec<u8>, String>;
    /// The device `stored_peer` wrote.
    fn peer_from_stored(bytes: &[u8]) -> Result<Self::PeerId, String>;
}

/// `stored_peer` for an id whose serde form is whole (a test's address, a bare number).
pub fn peer_by_serde<P: Serialize>(device: &P) -> Result<Vec<u8>, String> {
    bincode2::serialize(device).map_err(|e| format!("a device id: {e}"))
}

/// `peer_from_stored` for an id whose serde form is whole.
pub fn peer_from_serde<P: DeserializeOwned>(bytes: &[u8]) -> Result<P, String> {
    bincode2::deserialize(bytes).map_err(|e| format!("a device id: {e}"))
}

#[async_trait]
pub trait UnderlyingSessionTransport {
    type Message: MessageMetadata + Send + Sync + 'static;

    /// The next frame from any peer. `None` only once the transport has
    /// closed for good.
    async fn next_message(&self) -> Option<InboundFrame<Self::Message>>;
    /// Encode `frame` faithfully. ILM has already decided its extensions for
    /// this peer; a transport must not add, drop or reinterpret them.
    async fn send_message(
        &self,
        frame: OutboundFrame<Self::Message>,
    ) -> Result<(), NetworkError<OutboundFrame<Self::Message>>>;
    async fn connected_peers(&self) -> Vec<<Self::Message as MessageMetadata>::PeerId>;
    fn local_id(&self) -> <Self::Message as MessageMetadata>::PeerId;
    /// Runs one of the layer's own tasks. They call into this transport, the backend and the
    /// delivery, so a host whose I/O spawns tasks of its own must run them where that works: on
    /// its `LocalSet`, if that is what it has. The browser's own queue otherwise.
    #[cfg(target_arch = "wasm32")]
    fn spawn(&self, task: futures::future::LocalBoxFuture<'static, ()>) {
        wasm_bindgen_futures::spawn_local(task);
    }
}

#[derive(Debug, Serialize, Deserialize)]
pub enum Payload<M: MessageMetadata> {
    Ack {
        from_id: M::PeerId,
        to_id: M::PeerId,
        message_id: M::MessageId,
    },
    Message(M),
    Poll {
        from_id: M::PeerId,
        to_id: M::PeerId,
        /// The last message ID I received from you (for resync detection).
        /// If you sent me a message but I never received it, this will be None or
        /// lower than what you think you sent. You should then resend the missing message.
        last_received_from_peer: Option<M::MessageId>,
    },
}

impl<M: MessageMetadata> Payload<M> {
    pub fn source_id(&self) -> M::PeerId {
        match self {
            Payload::Ack { from_id, .. } => *from_id,
            Payload::Message(msg) => msg.source_id(),
            Payload::Poll { from_id, .. } => *from_id,
        }
    }
    pub fn destination_id(&self) -> M::PeerId {
        match self {
            Payload::Ack { to_id, .. } => *to_id,
            Payload::Message(msg) => msg.destination_id(),
            Payload::Poll { to_id, .. } => *to_id,
        }
    }

    pub fn message_id(&self) -> Option<M::MessageId> {
        match self {
            Payload::Ack { message_id, .. } => Some(*message_id),
            Payload::Message(msg) => Some(msg.message_id()),
            Payload::Poll { .. } => None,
        }
    }
}

#[derive(Debug)]
pub enum NetworkError<T> {
    SendFailed {
        reason: String,
        message: T,
    },
    ConnectionError(String),
    /// Refused at the door: the queue is at a cap from `QueueLimits`. No id
    /// was consumed, so the run stays contiguous.
    QueueFull {
        limit: QueueLimitKind,
        queued: usize,
        message: T,
    },
    BackendError(BackendError<T>),
    ShutdownFailed(String),
    SystemShutdown,
}

#[derive(Debug)]
pub enum BackendError<T> {
    StorageError(String),
    SendFailed { reason: String, message: T },
    NotFound,
}

#[derive(Debug, Copy, Clone)]
pub enum DeliveryError {
    NoReceiver,
    ChannelClosed,
    BadInput,
}

const MAX_MAP_SIZE: usize = 1000;

/// Poll cycles a head message waits, unacknowledged, before it is sent again.
///
/// The outbound path sends the LOWEST unsent id and breaks on the first message
/// it cannot send, and `can_send` refuses anything whose id is not greater than
/// `last_sent` -- so the message at the head cannot be retransmitted through
/// the normal route at all. Before this constant existed the only thing that
/// ever re-sent it was the emergency branch below, ten cycles later, which also
/// discarded `last_acked`: the protocol depended on its own recovery path for
/// ordinary packet loss, and everything queued behind the head waited for it.
///
/// Measured, with four ACKs in five dropped: ten of eighteen messages never
/// arrived in sixty seconds (`a_burst_survives_lost_acks`).
///
/// Counted in cycles rather than elapsed time because this crate compiles to
/// wasm32, where `Instant::now` is not available. The poll interval is 200ms,
/// so this is roughly a one-second retransmit.
/// How many messages may be in flight to one peer at a time.
///
/// This was one, and one is what a directory sync costs dearly. The outbound
/// path sent the lowest unsent id and stopped, so the whole queue waited on the
/// head's acknowledgement. Measured on the crate's own in-memory network with
/// four ACKs in five dropped: **2.7 seconds per message**. CI's file-manager
/// run had 96 queued behind one such head, which is over four minutes for a
/// sync the test gives up on long before.
///
/// A clean link never noticed, because there the head is acknowledged in
/// microseconds -- 96 messages drain in 34ms. The cost is entirely a
/// loss-recovery cost, and stop-and-wait pays it once per message rather than
/// once per window.
///
/// Eight, not more: acknowledgement is cumulative, so one surviving ACK retires
/// the whole window, and at four-in-five loss the chance that at least one of
/// eight survives is 83%. Larger windows buy little and put more unacknowledged
/// data on a link that is already dropping things.
///
/// Setting this to 1 restores the previous behaviour exactly, and the tests
/// that pin ordering and non-loss pass either way.
const SEND_WINDOW: usize = 8;

const RETRANSMIT_AFTER_BLOCKS: u32 = 5;

/// Max consecutive blocks before clearing stale state for a peer.
///
/// This is the "the peer came back with fresh state" case, not packet loss --
/// retransmission above handles that. It forgets what was SENT, so every
/// unacknowledged message goes out again, and never what was acknowledged.
const MAX_CONSECUTIVE_BLOCKS: u32 = 50;

pub struct ILM<M, B, L, N>
where
    M: MessageMetadata + Clone + Send + Sync + Serialize + for<'de> Deserialize<'de> + 'static,
    B: Backend<M> + Send + Sync + 'static,
    L: LocalDelivery<M> + Send + Sync + 'static,
    N: UnderlyingSessionTransport<Message = M> + Send + Sync + 'static,
{
    backend: Arc<B>,
    local_delivery: Arc<Mutex<Option<L>>>,
    network: Arc<N>,
    is_running: Arc<AtomicBool>,
    is_shutting_down: Arc<AtomicBool>,
    tracker: Arc<MessageTracker<M, B>>,
    numbering: numbering::Turn,
    poll_inbound_tx: citadel_io::tokio::sync::mpsc::UnboundedSender<()>,
    poll_outbound_tx: citadel_io::tokio::sync::mpsc::UnboundedSender<()>,
    known_peers: Arc<Mutex<Vec<M::PeerId>>>,
    /// Tracks consecutive block counts per peer for fallback clearing
    blocked_count: Arc<DashMap<M::PeerId, u32>>,
    /// Spaces out sends to peers that are absent or whose stream is dead.
    backoff: Arc<peer_backoff::PeerBackoff<M::PeerId>>,
    /// Whether each queue might hold something, so an idle session stops
    /// paying for the poll that proves it does not.
    ///
    /// Both loops woke every 200ms and fetched the WHOLE queue -- on the
    /// production backend that is a round trip to the agent plus a full blob
    /// deserialize, ten times a second per session, forever, to discover
    /// nothing. These start `true` (a reconnect may load a persisted queue),
    /// are re-derived by `process_outbound`/`process_inbound` from what they
    /// actually saw, and are consulted ONLY on a timer wake: a nudge always
    /// processes, because a nudge means something changed.
    ///
    /// Setting them cannot be forgotten by a future caller, because the only
    /// place that sets them is the same place that reads the queue.
    outbound_may_have_work: Arc<AtomicBool>,
    inbound_may_have_work: Arc<AtomicBool>,
    /// True only for the handle `new()` returned; false for the clone the
    /// background task owns.
    ///
    /// Drop used to ask `Arc::strong_count(&is_running) == 1`, which cannot be
    /// true while there is anything to stop: the task's own clone holds a
    /// second reference for exactly as long as the loops run. A flag says what
    /// the count was being used to guess at, and does not change meaning if a
    /// second internal clone is ever added.
    owns_background_task: bool,
    /// What each peer may be sent beyond the legacy frames, and the ACKs
    /// waiting to ride on the next frame to it.
    negotiation: Arc<Negotiation<M>>,
    limits: QueueLimits,
    on_acknowledged: Arc<dyn AckReport<M>>,
    delivery: delivery::Delivery<M>,
    /// Each message to an account and its copies, loaded on first use (fanout_ilm.rs).
    fanouts: Arc<Mutex<Option<fanout::FanoutBook<M>>>>,
    /// Records whose delivery is being reported now, with the record released: a cycle that
    /// meets one unreported leaves it to that report (fanout_ilm.rs `save_then_report`).
    reporting: Arc<std::sync::Mutex<std::collections::HashSet<u64>>>,
    /// Rows in the inbound queue: set from each full read, counted up per
    /// stored arrival in between, so the total cap costs no extra read.
    inbound_queued: Arc<AtomicUsize>,
    /// Deliveries handed to the application and not yet recorded (recording.rs).
    recording: Arc<recording::Recording>,
}

impl<M, B, L, N> Drop for ILM<M, B, L, N>
where
    M: MessageMetadata + Clone + Send + Sync + Serialize + for<'de> Deserialize<'de> + 'static,
    B: Backend<M> + Send + Sync + 'static,
    L: LocalDelivery<M> + Send + Sync + 'static,
    N: UnderlyingSessionTransport<Message = M> + Send + Sync + 'static,
{
    fn drop(&mut self) {
        if !self.owns_background_task {
            return;
        }

        // Stop, do not merely nudge. This used to send on `poll_outbound_tx`,
        // which wakes a loop that then re-reads `is_running` -- still true --
        // and carries on. Combined with a `strong_count == 1` guard that the
        // task's own clone made unreachable, Drop was a complete no-op: every
        // WASM-client restart or close left the outbound, inbound, network and
        // peer-polling loops running for ever against an abandoned backend,
        // polling every 200ms and syncing stale tracker state onto the same
        // durable per-CID keys the REPLACEMENT instance for that CID uses.
        self.toggle_off();

        // Wake both pollers so they observe it now rather than after their
        // next timeout.
        let _ = self.poll_outbound_tx.send(());
        let _ = self.poll_inbound_tx.send(());
    }
}

impl<M, B, L, N> ILM<M, B, L, N>
where
    M: MessageMetadata + Clone + Send + Sync + Serialize + for<'de> Deserialize<'de> + 'static,
    B: Backend<M> + Send + Sync + 'static,
    L: LocalDelivery<M> + Send + Sync + 'static,
    N: UnderlyingSessionTransport<Message = M> + Send + Sync + 'static,
{
    pub async fn new(
        backend: B,
        local_delivery: L,
        network: N,
        options: IlmOptions,
        queues: Queues<M>,
    ) -> Result<Self, BackendError<M>> {
        let (poll_inbound_tx, poll_inbound_rx) = citadel_io::tokio::sync::mpsc::unbounded_channel();
        let (poll_outbound_tx, poll_outbound_rx) =
            citadel_io::tokio::sync::mpsc::unbounded_channel();

        let backend = Arc::new(backend);
        let (numbering, reading) = queues.numbering.take_over().await;
        let tracker = Arc::new(MessageTracker::new(backend.clone()).await?);
        drop(reading);
        let this = Self {
            backend,
            local_delivery: Arc::new(Mutex::new(Some(local_delivery))),
            network: Arc::new(network),
            owns_background_task: true,
            is_running: Arc::new(AtomicBool::new(true)),
            is_shutting_down: Arc::new(AtomicBool::new(false)),
            tracker,
            numbering,
            poll_inbound_tx,
            poll_outbound_tx,
            known_peers: Arc::new(Mutex::new(Vec::new())),
            blocked_count: Arc::new(DashMap::new()),
            backoff: Arc::new(peer_backoff::PeerBackoff::new(OUTBOUND_BACKOFF)),
            outbound_may_have_work: Arc::new(AtomicBool::new(true)),
            inbound_may_have_work: Arc::new(AtomicBool::new(true)),
            negotiation: Arc::new(Negotiation::new(&options)),
            limits: queues.limits,
            on_acknowledged: queues.on_acknowledged,
            delivery: queues.delivery,
            fanouts: Arc::new(Mutex::new(None)),
            reporting: Arc::default(),
            inbound_queued: Arc::new(AtomicUsize::new(0)),
            recording: Arc::default(),
        };

        this.finish_moves().await?;
        this.settle().await?;
        this.spawn_background_tasks(poll_inbound_rx, poll_outbound_rx);

        Ok(this)
    }

    fn clone_internal(&self) -> Self {
        Self {
            backend: self.backend.clone(),
            local_delivery: self.local_delivery.clone(),
            network: self.network.clone(),
            is_running: self.is_running.clone(),
            is_shutting_down: self.is_shutting_down.clone(),
            tracker: self.tracker.clone(),
            numbering: self.numbering.clone(),
            poll_inbound_tx: self.poll_inbound_tx.clone(),
            poll_outbound_tx: self.poll_outbound_tx.clone(),
            known_peers: self.known_peers.clone(),
            blocked_count: self.blocked_count.clone(),
            backoff: self.backoff.clone(),
            outbound_may_have_work: self.outbound_may_have_work.clone(),
            inbound_may_have_work: self.inbound_may_have_work.clone(),
            owns_background_task: false,
            negotiation: self.negotiation.clone(),
            limits: self.limits,
            on_acknowledged: self.on_acknowledged.clone(),
            delivery: self.delivery.clone(),
            fanouts: self.fanouts.clone(),
            reporting: self.reporting.clone(),
            inbound_queued: self.inbound_queued.clone(),
            recording: self.recording.clone(),
        }
    }

    fn spawn_background_tasks(
        &self,
        mut poll_inbound_rx: citadel_io::tokio::sync::mpsc::UnboundedReceiver<()>,
        mut poll_outbound_rx: citadel_io::tokio::sync::mpsc::UnboundedReceiver<()>,
    ) {
        // Spawn outbound processing task
        let this = self.clone_internal();

        let background_task = async move {
            let this = &this;

            let outbound_handle = async move {
                loop {
                    if !this.can_run() {
                        break;
                    }

                    // Scoped so the pinned futures release their borrow of
                    // `poll_outbound_rx` before the drain below.
                    // Which branch woke us matters: a nudge means something
                    // changed and must always be processed, a timer tick need
                    // not be if the queue was empty last time we looked.
                    enum Wake {
                        Nudged,
                        Timer,
                        Closed,
                    }
                    let wake = {
                        // Use futures::select! for WASM compatibility instead of tokio::select!
                        let recv_fut = poll_outbound_rx.recv().fuse();
                        let sleep_fut = platform_sleep(OUTBOUND_POLL).fuse();
                        pin_mut!(recv_fut, sleep_fut);

                        select! {
                            res0 = recv_fut => if res0.is_some() { Wake::Nudged } else { Wake::Closed },
                            _ = sleep_fut => Wake::Timer,
                        }
                    };
                    if matches!(wake, Wake::Closed) {
                        log::warn!(target: "ism", "Poll outbound channel closed");
                        return;
                    }

                    // Coalesce a burst: every queued nudge asks for the same
                    // drain, and process_outbound below sends everything
                    // pending regardless of how many asked.
                    //
                    // But a drained nudge is still a nudge. This drain runs on
                    // EVERY wake, including a timer tick -- and the skip just
                    // below discards a timer tick when the hint says the queue
                    // was empty. So a nudge that landed while the loop was
                    // parked, if the timer fired at nearly the same instant and
                    // won the select, was eaten here and then thrown away
                    // there: the message sat stored, the hint stayed false,
                    // and every later tick skipped the read. A lost wakeup,
                    // permanent until some unrelated nudge arrived. On a
                    // loaded 3-core macOS runner the window was wide enough to
                    // hit on every run, at a different leg each time.
                    let mut wake = wake;
                    while poll_outbound_rx.try_recv().is_ok() {
                        wake = Wake::Nudged;
                    }

                    // Stopped meanwhile: the nudge was to say so, and nothing more goes out.
                    if !this.can_run() {
                        break;
                    }

                    if matches!(wake, Wake::Timer) {
                        this.backoff.tick();
                    }

                    // An idle session used to pay a full queue read ten times a
                    // second to be told there was nothing to send. Retransmission
                    // still needs the tick -- but only while something is queued,
                    // and that is exactly what the hint records.
                    if matches!(wake, Wake::Timer)
                        && !this.outbound_may_have_work.load(Ordering::Relaxed)
                    {
                        continue;
                    }

                    this.process_outbound().await;
                }
            };

            // Spawn inbound processing task
            let inbound_handle = async move {
                loop {
                    if !this.can_run() {
                        break;
                    }

                    // Use futures::select! for WASM compatibility instead of tokio::select!
                    let recv_fut = poll_inbound_rx.recv().fuse();
                    let sleep_fut = platform_sleep(INBOUND_POLL).fuse();
                    pin_mut!(recv_fut, sleep_fut);

                    // futures::select_biased! equivalent: list priority branches first
                    let mut nudged = false;
                    select! {
                        res0 = recv_fut => {
                            nudged = true;
                            if res0.is_none() {
                                // Return, exactly as the outbound loop above does. A
                                // tokio mpsc receiver yields None only once the channel
                                // is closed AND drained, and it never re-opens -- so
                                // recv() is Ready(None) forever after. Logging and
                                // falling through span the loop with nothing to await,
                                // and on wasm (spawn_local, one thread, cooperative)
                                // that never returns control to the JS event loop: the
                                // tab freezes. The outbound twin got this right; this
                                // one did not.
                                log::warn!(target: "ism", "Poll inbound channel closed");
                                return;
                            }
                        },
                        _ = sleep_fut => {},
                    }

                    // See the outbound twin. The inbound queue must keep being
                    // examined while it holds anything, so the hint stays true
                    // for as long as the queue is non-empty, and only an empty
                    // one stops the polls.
                    if !nudged && !this.inbound_may_have_work.load(Ordering::Relaxed) {
                        continue;
                    }

                    // Stopped meanwhile: the nudge was to say so, and nothing more is taken in.
                    if !this.can_run() {
                        break;
                    }

                    this.process_inbound().await;
                }
            };

            // Spawn network listener task
            let network_io_handle = async move {
                loop {
                    if !this.can_run() {
                        break;
                    }

                    // Stop when the transport is gone. `next_message()` resolves to
                    // None only when the underlying receiver is closed and drained,
                    // which is terminal -- so without this the loop spins on a future
                    // that is immediately Ready, with nothing to await. On wasm that
                    // starves the JS event loop and freezes the tab, and every
                    // close_connection() reaches it: logout, leader demotion, teardown.
                    if !this.process_next_network_message().await {
                        log::warn!(target: "ism", "Network transport closed; stopping network listener");
                        break;
                    }
                }
            };

            // Spawn task that periodically polls for connected peers to help establish intersession recovery
            let peer_polling_handle = async move {
                loop {
                    if !this.can_run() {
                        break;
                    }

                    this.poll_peers().await;

                    platform_sleep(Duration::from_secs(5)).await;
                }
            };

            // The loops end with this block. Left standing, one would keep what it holds: a lock,
            // or its turn at the store.
            let saved = {
                let expiry_handle_fused = this.run_expiry_sweeps().fuse();
                // Use futures::select! for WASM compatibility instead of tokio::select!
                let outbound_handle_fused = outbound_handle.fuse();
                let inbound_handle_fused = inbound_handle.fuse();
                let network_io_handle_fused = network_io_handle.fuse();
                let peer_polling_handle_fused = peer_polling_handle.fuse();
                pin_mut!(
                    outbound_handle_fused,
                    inbound_handle_fused,
                    network_io_handle_fused,
                    peer_polling_handle_fused,
                    expiry_handle_fused
                );
                select! {
                    _ = outbound_handle_fused => {
                        this.log_task_ended("Outbound processing");
                    },
                    _ = inbound_handle_fused => {
                        this.log_task_ended("Inbound processing");
                    },
                    _ = network_io_handle_fused => {
                        this.log_task_ended("Network IO");
                    },
                    _ = peer_polling_handle_fused => {
                        this.log_task_ended("Peer polling");
                    },
                    _ = expiry_handle_fused => {
                        this.log_task_ended("Queue expiry");
                    },
                }

                // The loops run on while this saves: one may be in the middle of a write, and a store
                // that takes one at a time gives this its turn only once that write is done.
                this.toggle_off();
                // A message the application already has is recorded and acknowledged before the
                // loops are let go: cut short there, it was shown here and sent again by its sender.
                let recorded = platform_timeout(RECORDING_LIMIT, this.recording.drained()).fuse();
                pin_mut!(recorded);
                loop {
                    select! {
                        recorded = recorded => {
                            if recorded.is_err() {
                                log::error!(target: "ism", "A delivery was not recorded within {RECORDING_LIMIT:?} of the stop; its sender will send it again");
                            }
                            break;
                        },
                        _ = outbound_handle_fused => {},
                        _ = inbound_handle_fused => {},
                        _ = network_io_handle_fused => {},
                        _ = peer_polling_handle_fused => {},
                        _ = expiry_handle_fused => {},
                    }
                }
                // Unless another instance has taken over the store: these are no longer its
                // state. The turn is let go before the write, so a write that never ends cannot
                // keep the next instance from starting.
                let save = async {
                    if this.numbering.wait().await.is_none() {
                        return Ok(());
                    }
                    platform_timeout(STOP_SAVE_LIMIT, this.tracker.sync_backend())
                        .await
                        .unwrap_or_else(|_| {
                            Err(BackendError::StorageError(format!(
                                "the store did not answer within {STOP_SAVE_LIMIT:?}"
                            )))
                        })
                }
                .fuse();
                pin_mut!(save);
                loop {
                    select! {
                        saved = save => break saved,
                        _ = outbound_handle_fused => {},
                        _ = inbound_handle_fused => {},
                        _ = network_io_handle_fused => {},
                        _ = peer_polling_handle_fused => {},
                        _ = expiry_handle_fused => {},
                    }
                }
            };
            if let Err(err) = saved {
                log::error!(target: "ism", "Failed to sync tracker state to backend on shutdown hook: {err:?}");
            }

            log::warn!(target: "ism", "Message system has shut down");

            drop(this.local_delivery.lock().await.take());
        };

        // Spawn a task that selects all three handles, and on any of them finishing, it will
        // set the atomic bool to false
        platform_spawn(self.network.as_ref(), background_task);
    }

    async fn poll_peers(&self) {
        let connected_peers_now = self.get_connected_peers().await;
        let mut current_peers_lock = self.known_peers.lock().await;
        let connected_peers_previous = current_peers_lock
            .iter()
            .copied()
            .sorted()
            .collect::<Vec<_>>();
        if connected_peers_now != connected_peers_previous {
            log::info!(target: "ism", "[RESYNC-PEERS] CID {}: Peers changed from {:?} to {:?}", self.network.local_id(), connected_peers_previous, connected_peers_now);

            // Now, send a poll to each new connected peer with resync state
            for peer_id in connected_peers_now
                .iter()
                .filter(|id| !connected_peers_previous.contains(id))
            {
                // Our delivery frontier for this peer, so it can tell what we
                // missed, and any expiry it has not acknowledged (skip.rs).
                if let Err(e) = self.send_poll(*peer_id).await {
                    log::error!(target: "ism", "Failed to send poll to new peer: {e:?}");
                    break;
                }
                // The resync reached it, so the stream is alive: whatever
                // pacing earlier failures earned is over.
                self.backoff.recovered(peer_id);
            }

            *current_peers_lock = connected_peers_now;
        }
    }

    async fn process_outbound(&self) {
        let pending_messages = match self.backend.get_pending_outbound().await {
            Ok(messages) => messages,
            Err(e) => {
                log::error!(target: "ism", "Failed to get pending outbound messages: {e:?}");
                // Deliberately does NOT clear the hint: a failed read is not
                // evidence of an empty queue, and treating it as one would stop
                // the poller on exactly the transport that just failed.
                return;
            }
        };

        // Recorded from what was actually read, right here, so the hint and the
        // queue cannot drift apart.
        self.outbound_may_have_work
            .store(!pending_messages.is_empty(), Ordering::Relaxed);

        // The roster may have changed: copies for devices that joined are
        // queued, and those for devices that left withdrawn, before the queue
        // is read again next cycle (fanout_ilm.rs).
        self.reconcile_devices().await;

        // Group messages by PeerId
        let mut grouped_messages: HashMap<M::PeerId, Vec<M>> = HashMap::new();
        for msg in pending_messages {
            grouped_messages
                .entry(msg.destination_id())
                .or_default()
                .push(msg);
        }

        let connected_peers = &self.network.connected_peers().await;
        let local_cid = self.network.local_id();
        // Only when there is something to report. This loop runs every 200ms
        // per session, so unconditionally it emits 5 lines/sec/session saying
        // "0 messages" -- which drowns the `error!`s below it in the same
        // target. Those errors are the only record of a failed delivery, so
        // the noise here is what makes them unreadable rather than merely
        // verbose.
        let pending_total: usize = grouped_messages.values().map(|v| v.len()).sum();
        if pending_total > 0 {
            log::info!(target: "ism", "[ILM-OUTBOUND] CID {local_cid}: {} messages in {} groups, {} connected peers: {:?}",
                pending_total,
                grouped_messages.len(),
                connected_peers.len(),
                connected_peers);
        }

        // Process each peer's messages concurrently
        futures::stream::iter(grouped_messages).for_each_concurrent(None, |(peer_id, messages)|  {
            async move {
                if !connected_peers.contains(&peer_id) {
                    // Each device's copy waits for that device: every device
                    // of an account receives every message (fanout.rs).
                    // Announced on the transition only: this cycle repeats
                    // five times a second for as long as the peer stays away.
                    if self.backoff.found_unreachable(peer_id) {
                        log::warn!(target: "ism", "[ILM-OUTBOUND] CID {local_cid}: Peer {peer_id} is not connected, holding {} messages until it is", messages.len());
                    } else {
                        log::debug!(target: "ism", "[ILM-OUTBOUND] CID {local_cid}: Peer {peer_id} is still not connected, holding {} messages", messages.len());
                    }
                    return;
                }
                if self.backoff.found_reachable(&peer_id) {
                    log::info!(target: "ism", "[ILM-OUTBOUND] CID {local_cid}: Peer {peer_id} is connected again");
                }
                if self.backoff.is_cooling(&peer_id) {
                    log::debug!(target: "ism", "[ILM-OUTBOUND] CID {local_cid}: Peer {peer_id} is backing off, holding {} messages", messages.len());
                    return;
                }

                // Nothing goes out while its id may still change (renumber.rs). Once none does,
                // these rows are from before: the next cycle reads them again.
                if self.tracker.is_moving(&peer_id) {
                    if let Err(e) = self.go_on_moving(peer_id).await {
                        log::error!(target: "ism", "[ILM-RENUMBER] the messages queued for peer {peer_id} are not all under their new ids; the next cycle goes on: {e:?}");
                    } else if self.poll_outbound_tx.send(()).is_err() {
                        log::warn!(target: "ism", "Failed to send poll signal for outbound messages");
                    }
                    return;
                }

                // Sort messages by MessageId
                let messages = messages.into_iter().sorted_by_key(|r| r.message_id()).unique_by(|r| r.message_id()).collect::<Vec<_>>();

                // Never send below the acknowledged frontier. A row there that
                // was sent is one whose clear failed or whose ACK came
                // implicitly from a Poll: the peer has it, so it is reported and
                // cleared, not retransmitted. One there that was never sent was
                // overtaken by a frontier this node did not number: renumbered
                // past it and sent, never cleared (sent_through.rs).
                let acked = self.tracker.last_acked.get(&peer_id).map(|v| *v);
                let mut split = sent_through::split_acknowledged(messages, acked, self.tracker.sent_through_of(&peer_id));
                if split.overtaken {
                    // Another instance on this store may have sent them.
                    if let Err(e) = self.tracker.refresh_sent_through().await {
                        log::error!(target: "ism", "[ILM-RENUMBER] could not read what was sent to peer {peer_id}: {e:?}");
                    }
                    let rows = split.covered.into_iter().chain(split.rest).collect();
                    split = sent_through::split_acknowledged(rows, acked, self.tracker.sent_through_of(&peer_id));
                }
                let covered: Vec<_> = split.covered.iter().map(|m| m.message_id()).collect();
                self.report_acknowledged(peer_id, split.covered).await;
                if let (true, Some(acked)) = (split.overtaken, acked) {
                    self.renumber_overtaken(peer_id, &covered, acked).await;
                    // The next cycle sends them, after the vacancy notice.
                    if self.poll_outbound_tx.send(()).is_err() {
                        log::warn!(target: "ism", "Failed to send poll signal for outbound messages");
                    }
                    return;
                }
                let messages = split.rest;
                if let Some(head) = messages.first() {
                    self.vacate_beneath(peer_id, head.message_id()).await;
                }

                // One message at a time per peer, and STOP at the first that
                // cannot go. That is what keeps the wire ordered.
                //
                // A version of this pipelined up to eight per cycle, so a lost
                // message no longer held up the ones behind it: the lost-ACK
                // burst went from 2.5s to 0.01s. It was reverted, because the
                // RECEIVER has no contiguity gate -- `process_inbound` delivers
                // whatever is pending, sorted within the batch, and never holds
                // message N+1 waiting for N. Stop-and-wait was what made the
                // ordering hold, and revfs applies operations in the order it
                // receives them: a create arriving after the write into it is a
                // worse outcome than a slow sync.
                //
                // The retransmission below is the part that mattered, and it
                // stands: without it the head could not be repeated at all and
                // the queue stopped dead.
                // How many are behind the head, captured before the loop
                // consumes them.
                //
                // `[ILM-OUTBOUND]` reports a total across all peers once per
                // cycle at info!, and `[ILM-BLOCKED]` reports the head once per
                // transition. Neither says how much is piled up behind that
                // head for THIS peer, and that is the number which separates
                // one lost ACK from a link that has stopped: a CI run showed
                // one side at 12 queued, then 13, while the other sat at 1 and
                // recovered. Reconstructing that meant diffing consecutive
                // info lines by eye.
                let queued: usize = messages.len();

                // Room in the window: how many more may go out before the
                // oldest unacknowledged one has to come back.
                //
                // "In flight" is every id already sent and not yet acked --
                // above `last_acked`, at or below `last_sent`. Recomputed from
                // the queue each cycle rather than counted incrementally, so a
                // dropped or re-delivered message cannot leave the count
                // drifting from what is actually outstanding.
                let acked_upto = self.tracker.last_acked.get(&peer_id).map(|v| *v);
                let sent_upto = self.tracker.last_sent.get(&peer_id).map(|v| *v);
                let outstanding: usize = match sent_upto {
                    None => 0,
                    Some(sent) => messages
                        .iter()
                        .filter(|m| {
                            let id = m.message_id();
                            id <= sent && acked_upto.map(|a| id > a).unwrap_or(true)
                        })
                        .count(),
                };
                // Closed until this peer has acknowledged something.
                //
                // The receiver takes the lowest id waiting from a peer as the
                // start of the run when it has delivered nothing yet, and that
                // is only sound while one message is in flight: with the window
                // open from the start, losing the true first message would make
                // the second look like the beginning, and acknowledging it would
                // cumulatively retire the one that was lost.
                let window: usize = if self.tracker.window_open(&peer_id) { SEND_WINDOW } else { 1 };
                let mut budget: usize = window.saturating_sub(outstanding);
                // The head does the block accounting; the messages behind it
                // are not "blocked", they are simply not its turn.
                let mut head_accounted: bool = false;

                'peer: for msg in messages {
                    let message_id = msg.message_id();
                    let last_acked = self.tracker.last_acked.get(&peer_id).map(|v| *v);
                    let last_sent = self.tracker.last_sent.get(&peer_id).map(|v| *v);
                    let can_send = self.tracker.can_send(&peer_id, &message_id);

                    // `debug!`, not `info!`, and this is not a style choice.
                    //
                    // Before the loop stopped at the first message it could not
                    // send, this fired once per cycle. It now considers every
                    // queued message, so at the 200ms poll it is 5 lines per
                    // second per QUEUED MESSAGE -- measured at 31,918 lines in a
                    // single CI run, against 2,086 before. The same function
                    // already carries a comment about exactly this: the noise
                    // "drowns the `error!`s below it in the same target".
                    //
                    // In the WASM client each of these is a console write on the
                    // browser's main thread, so the volume is not only
                    // unreadable, it is spent.
                    log::debug!(target: "ism", "[ILM-OUTBOUND] CID {local_cid} -> peer {peer_id}: msg_id={message_id}, can_send={can_send}, last_acked={last_acked:?}, last_sent={last_sent:?}");

                    if can_send {
                        // Window full: the rest wait for an acknowledgement,
                        // not for a timer.
                        if budget == 0 {
                            log::debug!(target: "ism", "[ILM-SEND] CID {local_cid} -> peer {peer_id}: window full at {window}, {queued} queued");
                            break 'peer;
                        }
                        // The peer must hear of an expiry before what follows it,
                        // or it holds this message behind the hole.
                        if !head_accounted && budget == window && self.tracker.outstanding_skip(&peer_id).is_some() {
                            if let Err(e) = self.send_poll(peer_id).await {
                                log::debug!(target: "ism", "[ILM-SKIP] could not send the vacancy notice to peer {peer_id}: {e:?}");
                            }
                        }
                        if let Err(e) = self.tracker.record_sending(peer_id, message_id).await {
                            log::error!(target: "ism", "[ILM-SEND] could not record msg_id={message_id} as sending to peer {peer_id}; not sent: {e:?}");
                            break 'peer;
                        }
                        log::info!(target: "ism", "[ILM-SEND] CID {local_cid} -> peer {peer_id}: SENDING msg_id={message_id}");
                        if let Err(e) = self.send_data(msg).await {
                            if self.backoff.send_failed(peer_id) {
                                log::error!(target: "ism", "[ILM-SEND] FAILED: {:?}; backing off, messages stay queued", e);
                            } else {
                                log::debug!(target: "ism", "[ILM-SEND] FAILED again: {:?}", e);
                            }
                            // The wire refused it. Trying the next id would put
                            // a gap on a link that just failed, so stop here and
                            // let the next cycle retry this same id.
                            break 'peer;
                        } else {
                            log::info!(target: "ism", "[ILM-SEND] SUCCESS: msg_id={message_id}");
                            if self.backoff.recovered(&peer_id) {
                                log::info!(target: "ism", "[ILM-SEND] CID {local_cid} -> peer {peer_id}: sends succeed again");
                            }
                            if let Err(err) = self.tracker.mark_sent(peer_id, message_id).await {
                                log::error!(target: "ism", "Failed to mark message as sent: {err:?}");
                            }
                            // Reset block counter on successful send
                            self.blocked_count.remove(&peer_id);
                            budget -= 1;
                            continue 'peer;
                        }
                    } else if head_accounted {
                        // Already sent and awaiting an ACK, and not the head, so
                        // there is nothing to count and nothing to retransmit.
                        // Keep walking: a sendable id may be behind it.
                        continue 'peer;
                    } else {
                        head_accounted = true;
                        // Increment block counter for this peer
                        let mut block_count = self.blocked_count.entry(peer_id).or_insert(0);
                        *block_count += 1;
                        let current_count = *block_count;
                        drop(block_count);

                        // Announced ONCE, then quiet.
                        //
                        // Waiting for an ACK is the normal steady state of a
                        // stop-and-wait link, and this fires every 200ms per
                        // peer for as long as the wait lasts. A CI run of one
                        // stuck link is hundreds of consecutive lines of it --
                        // at `warn!`, which in the WASM client is a synchronous
                        // console write on the browser's main thread, in a loop,
                        // while the thing it is complaining about is starved of
                        // that thread.
                        //
                        // The transition INTO blocked is the news. Everything
                        // after it is the same news again.
                        if current_count == 1 {
                            log::warn!(target: "ism", "[ILM-BLOCKED] CID {local_cid} -> peer {peer_id}: msg_id={message_id} blocked, awaiting ACK, {queued} queued for this peer");
                        } else {
                            log::debug!(target: "ism", "[ILM-BLOCKED] CID {local_cid} -> peer {peer_id}: msg_id={message_id} blocked (awaiting ACK), consecutive_blocks={current_count}, {queued} queued");
                        }

                        // Silent through fifty cycles: the peer most likely
                        // came back with fresh state, and nothing we have sent
                        // means anything to it. Checked BEFORE retransmission,
                        // because at that point sending the same message again
                        // is the thing that has already failed fifty times.
                        if current_count >= MAX_CONSECUTIVE_BLOCKS {
                            log::warn!(target: "ism", "[ILM-BLOCKED-RECOVERY] CID {local_cid} -> peer {peer_id}: re-sending everything unacknowledged after {current_count} consecutive blocks, {queued} queued for this peer");
                            if let Err(e) = self.tracker.reset_for_resend(peer_id).await {
                                log::error!(target: "ism", "[ILM-BLOCKED-RECOVERY] Failed to persist the reset: {:?}", e);
                            }
                            self.blocked_count.remove(&peer_id);
                            // Let the next cycle start over with clean state.
                            break 'peer;
                        }

                        // Send it again.
                        //
                        // `can_send` is false because `msg_id > last_sent` is
                        // false -- this message has been sent and not
                        // acknowledged, which is precisely the case that calls
                        // for a retransmission rather than for waiting. The
                        // receiver de-duplicates and acknowledges again (see
                        // the `duplicate_reack` test), so a repeat costs one
                        // packet and never a duplicate delivery.
                        //
                        // `last_sent` and `last_acked` are both left alone: a
                        // retransmission moves neither, and the block counter
                        // keeps running as the retransmit clock.
                        if current_count.is_multiple_of(RETRANSMIT_AFTER_BLOCKS) {
                            // `info!`: a retransmission is expected on a lossy
                            // link, and at one per second per peer a `warn!`
                            // has the same cost as the blocked line above.
                            log::info!(target: "ism", "[ILM-RETRANSMIT] CID {local_cid} -> peer {peer_id}: msg_id={message_id}, unacknowledged for {current_count} cycles");
                            // A head the peer will not deliver may be waiting on
                            // an expiry it never heard about: repeat it.
                            if self.tracker.outstanding_skip(&peer_id).is_some() {
                                if let Err(e) = self.send_poll(peer_id).await {
                                    log::debug!(target: "ism", "[ILM-SKIP] could not repeat the vacancy notice to peer {peer_id}: {e:?}");
                                }
                            }
                            if let Err(e) = self.send_data(msg).await {
                                if self.backoff.send_failed(peer_id) {
                                    log::error!(target: "ism", "[ILM-RETRANSMIT] FAILED: {:?}; backing off, messages stay queued", e);
                                } else {
                                    log::debug!(target: "ism", "[ILM-RETRANSMIT] FAILED again: {:?}", e);
                                }
                            }
                        }

                        // The head stays unacknowledged, but the window does
                        // not stop at it. Everything behind it that is still
                        // unsent and inside the window goes out on this same
                        // cycle -- which is the whole point: one surviving
                        // cumulative ACK then retires the head and the run
                        // behind it together.
                        continue 'peer;
                    }
                }
            }
        }).await
    }

    /// Direct access to the tracker, for tests that need to drive its
    /// bookkeeping (eviction, frontiers) without staging the network traffic
    /// that would produce it. Feature-gated: the alternative is making the
    /// tracker public.
    #[cfg(feature = "testing")]
    pub fn tracker_for_tests(&self) -> &crate::message_tracker::MessageTracker<M, B> {
        &self.tracker
    }

    /// The next id this peer would be given, without consuming it.
    ///
    /// Feature-gated and read-only, for the same reason as
    /// `tracker_for_tests`. A test that asserts a refused send did not burn an id needs to
    /// see the counter, and minting one to look at it would be the very thing
    /// under test.
    #[cfg(feature = "testing")]
    pub fn peek_next_id_for_tests(&self, peer_id: M::PeerId) -> M::MessageId {
        self.tracker
            .next_unique_id
            .get(&peer_id)
            .map(|entry| *entry)
            .unwrap_or_default()
    }

    /// Returns false once the underlying transport has closed, so the caller stops
    /// rather than spinning on a receiver that is Ready(None) forever.
    async fn process_next_network_message(&self) -> bool {
        let Some(frame) = self.network.next_message().await else {
            return false;
        };
        self.absorb_extensions(&frame).await;
        // A frame from the peer proves its stream is alive, whatever the last
        // send to it did: whatever pacing its failures earned is over.
        self.backoff.recovered(&frame.payload.source_id());
        {
            match frame.payload {
                Payload::Poll {
                    from_id,
                    last_received_from_peer,
                    ..
                } => {
                    log::info!(target: "ism", "[RESYNC] Received Poll from peer {from_id:?} with last_received_from_peer={last_received_from_peer:?}");

                    // If peer reports receiving nothing (fresh state after reconnect),
                    // fully reset our tracking state for that peer to allow fresh communication.
                    // This handles the case where the sender has stale state from before disconnect.
                    if last_received_from_peer.is_none() {
                        log::info!(target: "ism", "[RESYNC] Peer {from_id:?} reports fresh state - re-sending everything it has not acknowledged");
                        if let Err(e) = self.tracker.reset_for_resend(from_id).await {
                            log::error!(target: "ism", "[RESYNC] Failed to persist the reset: {:?}", e);
                        }
                        // Its store may be new (a new install, data cleared): it numbers from a
                        // fresh seed, past what we delivered from it, and can pass the gap over
                        // only once it knows where we are. Answered only with something to say,
                        // so two fresh stores do not poll each other for ever.
                        if self.tracker.last_delivered.contains_key(&from_id) {
                            if let Err(e) = self.send_poll(from_id).await {
                                log::warn!(target: "ism", "[RESYNC] could not tell peer {from_id:?} our frontier: {e:?}");
                            }
                        }
                    } else if let Some(their_received) = last_received_from_peer {
                        // CRITICAL: Update last_acked based on what peer reports receiving.
                        // This acts as an implicit ACK for all messages up to last_received_from_peer.
                        // Without this, after hard disconnect/reconnect, our messages remain blocked
                        // waiting for ACKs that were lost during the disconnect.
                        if let Err(e) = self.tracker.update_ack(from_id, their_received).await {
                            log::error!(target: "ism", "[RESYNC] Failed to update last_acked from Poll: {:?}", e);
                        } else {
                            log::info!(target: "ism", "[RESYNC] Updated last_acked[{from_id:?}] = {their_received:?} (implicit ACK)");
                        }

                        // Check if the peer is missing messages we sent
                        // `last_received_from_peer` is what THEY last received FROM US
                        // `last_sent` is what WE last sent TO THEM
                        let our_last_sent_to_peer =
                            self.tracker.last_sent.get(&from_id).map(|v| *v);

                        // Detect gap: we sent something but they only received part
                        if let Some(our_sent) = our_last_sent_to_peer {
                            if our_sent > their_received {
                                log::info!(target: "ism", "[RESYNC] Gap detected: we sent {:?} but peer only received {:?}", our_sent, their_received);
                                // Clear our last_sent to allow resending the blocked message
                                if let Err(e) = self.tracker.clear_last_sent(&from_id).await {
                                    log::error!(target: "ism", "[RESYNC] Failed to clear last_sent: {:?}", e);
                                }
                            }
                        }
                    }

                    // Trigger process_outbound which will now be able to send
                    // (since we cleared last_sent, can_send() will return true)
                    if self.poll_outbound_tx.send(()).is_err() {
                        log::warn!(target: "ism", "Failed to send poll signal for outbound messages");
                    }
                }

                Payload::Ack {
                    from_id,
                    message_id,
                    to_id,
                } => self.handle_ack(from_id, to_id, message_id).await,
                Payload::Message(msg) => {
                    if msg.destination_id() != self.network.local_id() {
                        log::warn!(target: "ism", "Received message for another peer");
                        return true; // skipped this message; the transport is unaffected
                    }

                    // The duplicate check is `tracker.has_received` below, and
                    // only that.
                    //
                    // There used to be another one here that fetched the ENTIRE
                    // OUTBOUND queue -- a full store round trip per inbound
                    // message -- and asked whether any message WE had sent
                    // shared an id and a source with this one. It could not
                    // match. `send_raw_message` requires `source_id ==
                    // local_id` for everything we send and refuses
                    // `destination_id == local_id`, so every outbound message
                    // has our id as its source; an inbound message that reached
                    // this point has our id as its DESTINATION, and its source
                    // is therefore some peer. The two sources can never be
                    // equal for conforming traffic.
                    //
                    // Worse than dead: had it ever matched, it returned early
                    // and the message was never stored.

                    // Store BEFORE marking received.
                    //
                    // This used to call `mark_received` first, which persists
                    // "(source, id) has arrived", and only then store the
                    // message — logging and dropping any store failure. The
                    // sender is not ACKed here, so it retransmits; the
                    // retransmission then matched the mark, took the duplicate
                    // branch below, and was ACKed. The sender cleared the
                    // message from its queue and the receiver never had it. One
                    // failed store meant permanent, silent loss with the sender
                    // shown "sent".
                    //
                    // Reading the tracker without recording lets the durable
                    // write happen first: if it fails, nothing claims the
                    // message arrived and the next retransmission tries again.
                    if self.tracker.has_received(msg.source_id(), msg.message_id()) {
                        // Received before -- but "received" and "delivered" are
                        // no longer the same thing. A message held behind a gap
                        // has been received and stored and must NOT be
                        // acknowledged: the ACK is cumulative and would retire
                        // the missing id beneath it.
                        if self
                            .tracker
                            .safe_to_ack(&msg.source_id(), &msg.message_id())
                        {
                            self.acknowledge(&msg).await;
                        } else {
                            // Nudge the inbound loop instead: the gap this one
                            // is waiting behind may have just been filled by the
                            // message that arrived before it, or be none (settle.rs).
                            self.resume_at(msg.source_id(), msg.message_id()).await;
                            log::debug!(target: "ism", "Held msg_id={} from {} re-arrived; re-examining the inbound queue", msg.message_id(), msg.source_id());
                            if self.poll_inbound_tx.send(()).is_err() {
                                log::warn!(target: "ism", "Failed to send poll signal for inbound messages");
                            }
                        }
                    } else {
                        let source_id = msg.source_id();
                        let message_id = msg.message_id();

                        // The total cap, except for the one message that can be
                        // delivered at once: refusing the id a full queue of held
                        // messages is waiting on would wedge it for good.
                        let queued = self.inbound_queued.load(Ordering::Relaxed);
                        if queued >= self.limits.max_pending_total()
                            && !self
                                .tracker
                                .is_next_deliverable(&source_id, &message_id, false)
                        {
                            log::warn!(target: "ism", "[ILM-INBOUND] Refusing msg_id={message_id} from {source_id}: {queued} inbound rows already queued; unacknowledged, so it will be sent again");
                            return true;
                        }

                        if let Err(e) = self.backend.store_inbound(msg).await {
                            // Deliberately NOT marked received: leaving the
                            // sender un-ACKed is what makes this recoverable.
                            log::error!(target: "ism", "Failed to store inbound message, leaving it unacknowledged so the sender retries: {e:?}");
                        } else {
                            self.inbound_queued.fetch_add(1, Ordering::Relaxed);
                            // One store round trip, not two. See `record_arrival`.
                            if let Err(e) = self.tracker.record_arrival(source_id, message_id).await
                            {
                                log::error!(target: "ism", "Failed to record the arrival of msg_id={message_id} from {source_id}: {e:?}");
                            }

                            if self.poll_inbound_tx.send(()).is_err() {
                                log::warn!(target: "ism", "Failed to send poll signal for inbound messages");
                            }
                        }
                    }
                }
            }
        }
        true
    }

    /// A cumulative ACK from `from_id`, standalone or folded into a data frame.
    async fn handle_ack(&self, from_id: M::PeerId, to_id: M::PeerId, message_id: M::MessageId) {
        log::info!(target: "ism", "[ILM-ACK-RECV] Received ACK from_id={from_id} msg_id={message_id} to_id={to_id} local_id={}", self.network.local_id());
        if to_id != self.network.local_id() {
            log::warn!(target: "ism", "[ILM-ACK-RECV] ACK not for us - ignoring");
            // Ignoring one misaddressed ACK; the transport is unaffected.
            return;
        }

        // Update the tracker with the new ACK
        if let Err(err) = self.tracker.update_ack(from_id, message_id).await {
            log::error!(target: "ism", "[ILM-ACK-RECV] Failed to update tracker: {err:?}");
        } else {
            log::info!(target: "ism", "[ILM-ACK-RECV] Tracker updated - unblocking peer {from_id}");
        }

        log::trace!(target: "ism", "Received ACK from peer {from_id}, message # {message_id}");

        // Everything at or below the acked id, not just the id named.
        //
        // Acknowledgement is cumulative everywhere else in this
        // crate: `update_ack` keeps a high-water mark and discards
        // anything at or below it, the window counts in flight as
        // `id <= last_sent && id > last_acked`, and SEND_WINDOW is
        // justified on exactly that -- one surviving ACK retires the
        // whole window. Clearing only the named id left the rows for
        // ids whose own ACKs were lost sitting in the outbound store.
        //
        // Which is not merely a leak. `process_outbound` sorts
        // ascending and stops at the first message it cannot send,
        // and `can_send` is false for an id at or below
        // `last_acked`. The head branch that handles "cannot send"
        // assumes one reason for it -- sent and awaiting an ACK --
        // so it retransmits. The receiver dedups and re-ACKs the
        // same id, `update_ack` discards that as stale, and the peer
        // stays blocked until MAX_CONSECUTIVE_BLOCKS (fifty cycles,
        // ten seconds) trips BLOCKED-RECOVERY, which wipes the
        // peer's ack/sent state and closes the send window back to
        // one. Per stale row.
        // Only rows that were SENT: one the ACK covers without having been
        // sent is renumbered by the outbound cycle, never cleared
        // (sent_through.rs).
        match self.backend.get_pending_outbound().await {
            Ok(pending) => {
                let to_peer: Vec<M> = pending
                    .into_iter()
                    .filter(|m| m.destination_id() == from_id)
                    .collect();
                let split = sent_through::split_acknowledged(
                    to_peer,
                    Some(message_id),
                    self.tracker.sent_through_of(&from_id),
                );
                self.report_acknowledged(from_id, split.covered).await;
            }
            Err(e) => {
                // Left queued: at or below the frontier, the outbound cycle
                // finds them covered and reports them then.
                log::error!(target: "ism", "Failed to read outbound while clearing ACKed messages: {e:?}");
            }
        }

        // Poll any pending outbound messages
        if self.poll_outbound_tx.send(()).is_err() {
            log::warn!(target: "ism", "Failed to send poll signal for outbound messages");
        }
        self.negotiation.forget_hints_through(from_id, message_id);
    }

    /// The preferred entrypoint for sending messages. Unlike `[Self::send_raw_message]`, this
    /// ensures the message is properly created
    pub async fn send_to(
        &self,
        to: M::PeerId,
        contents: impl Into<M::Contents>,
    ) -> Result<(), NetworkError<M>> {
        self.send_to_with_hint(to, contents, None).await
    }

    /// `send_to`, saying what the contents are so they can be compressed.
    ///
    /// `None` means "do not compress", exactly as `send_to`. A hint is used
    /// only toward a peer that has advertised a codec this node also enabled;
    /// toward any other peer the frame is the legacy one.
    pub async fn send_to_with_hint(
        &self,
        to: M::PeerId,
        contents: impl Into<M::Contents>,
        hint: Option<CompressionHint>,
    ) -> Result<(), NetworkError<M>> {
        self.enqueue(to, contents, hint).await.map(|_| ())
    }

    /// Queues `contents` in `to`'s stream under the next id, and returns it.
    pub(crate) async fn enqueue(
        &self,
        to: M::PeerId,
        contents: impl Into<M::Contents>,
        hint: Option<CompressionHint>,
    ) -> Result<M::MessageId, NetworkError<M>> {
        let Some(_turn) = self.numbering.wait().await else {
            return Err(NetworkError::SystemShutdown);
        };
        let unknown = !self.tracker.next_unique_id.contains_key(&to);
        let id = self.tracker.next_id(to);
        let message = M::construct_from_parts(self.network.local_id(), to, id, contents);
        // Refused before its number is used, so the next message takes it.
        let message = self.admit(message).await?;
        self.tracker.use_id(to, id);
        // Recorded before the message is queued: the outbound loop may send
        // it the instant it is stored.
        if let Some(hint) = hint {
            self.negotiation.record_hint(to, id, hint);
        }
        if let Err(err) = self.put(message).await {
            // Its row may be in the store all the same, so the number is not
            // given out again (numbering.rs).
            self.negotiation.forget_hint(to, id);
            return Err(err);
        }
        if let Err(e) = self.tracker.save_next_ids().await {
            log::error!(target: "ism", "msg_id={id} for {to} is queued, but the counter could not be saved; the next start reads it off the queue: {e:?}");
        }
        if unknown {
            self.vacate_for_an_unknown_peer(to, id).await;
        }
        Ok(id)
    }

    /// This message should only be used internally or if the developer needs to manually
    /// create messages. In this case, the message ID must be an auto-incremented value to
    /// ensure uniqueness, and the source_id must match the ID of the node sending the message
    /// in the networking layer. Additionally, the source and destination fields cannot be the same
    pub async fn send_raw_message(&self, message: M) -> Result<(), NetworkError<M>> {
        let message = self.admit(message).await?;
        self.put(message).await
    }

    /// Refuses a message that cannot be queued, before anything is written for it.
    async fn admit(&self, message: M) -> Result<M, NetworkError<M>> {
        if message.source_id() != self.network.local_id() {
            return Err(NetworkError::SendFailed {
                reason: "Source ID does not match network peer ID".into(),
                message,
            });
        }

        if message.destination_id() == self.network.local_id() {
            return Err(NetworkError::SendFailed {
                reason: "Cannot send message to self".into(),
                message,
            });
        }

        if !self.can_run() {
            return Err(NetworkError::SystemShutdown);
        }

        // Backpressure. REFUSED, not dropped: discarding a queued message
        // would put a hole in the id run, and the caller learns which
        // message failed rather than one vanishing. A failed read refuses
        // too -- a queue that cannot be counted cannot be bounded.
        let destination = message.destination_id();
        let pending = match self.backend.get_pending_outbound().await {
            Ok(pending) => pending,
            Err(err) => return Err(NetworkError::BackendError(err)),
        };
        let for_peer = pending
            .iter()
            .filter(|m| m.destination_id() == destination)
            .count();
        let refused = if for_peer >= self.limits.max_pending_per_peer() {
            Some((QueueLimitKind::PerPeer, for_peer))
        } else if pending.len() >= self.limits.max_pending_total() {
            Some((QueueLimitKind::Total, pending.len()))
        } else {
            None
        };
        if let Some((limit, queued)) = refused {
            log::warn!(target: "ism", "[ILM-OUTBOUND] Refusing send to peer {destination:?}: {queued} already queued and unacknowledged ({limit:?} cap)");
            return Err(NetworkError::QueueFull {
                limit,
                queued,
                message,
            });
        }
        Ok(message)
    }

    /// Queues an admitted message.
    async fn put(&self, message: M) -> Result<(), NetworkError<M>> {
        self.backend
            .store_outbound(message)
            .await
            .map_err(|err| match err {
                BackendError::SendFailed { reason, message } => {
                    NetworkError::SendFailed { reason, message }
                }
                err => NetworkError::BackendError(err),
            })?;

        // Wake the outbound loop now rather than letting the message wait
        // out the 200ms OUTBOUND_POLL timer (mean ~100ms per message, paid
        // on every send).
        //
        // This nudge was previously removed to break a "process_outbound →
        // send_message_internal → poll_outbound_tx → process_outbound"
        // feedback loop. That loop cannot run through here: `store_outbound`
        // above is called from exactly one place -- this function -- and its
        // only callers are `enqueue` and `send_raw_message`, which the tests
        // use. `send_message_internal`, which is what process_outbound
        // actually calls, never reaches either. So the nudge fires once per
        // USER send, and the loop it wakes does not send on this channel.
        //
        // The loop also drains queued nudges before draining the backend, so
        // a burst of sends costs one pass, not one pass per message.
        // Belt to the fix above's braces: the hint is the durable state and
        // the nudge only the wake, so a stored message marks the queue as
        // possibly non-empty itself rather than relying on its nudge being
        // the wake that happens to win the select.
        self.outbound_may_have_work.store(true, Ordering::Relaxed);
        let _ = self.poll_outbound_tx.send(());
        Ok(())
    }

    /// Shutdown the message system gracefully
    /// This will stop the background tasks and wait for pending outbound messages to be processed
    pub async fn shutdown(&self, timeout: Duration) -> Result<(), NetworkError<M>> {
        if self.is_shutting_down.fetch_or(true, Ordering::SeqCst) {
            return Ok(());
        }
        // Wait for pending messages to be processed
        let result = platform_timeout(timeout, async {
            let pending_outbound_task = async move {
                while !self
                    .backend
                    .get_pending_outbound()
                    .await
                    .map_err(NetworkError::BackendError)?
                    .is_empty()
                {
                    platform_sleep(Duration::from_millis(100)).await;
                }

                Ok(())
            };

            let pending_inbound_task = async move {
                while !self
                    .backend
                    .get_pending_inbound()
                    .await
                    .map_err(NetworkError::BackendError)?
                    .is_empty()
                {
                    platform_sleep(Duration::from_millis(100)).await;
                }

                Ok(())
            };

            citadel_io::tokio::try_join!(pending_outbound_task, pending_inbound_task)?;

            Ok::<_, NetworkError<M>>(())
        })
        .await;

        match result {
            Ok(inner_result) => inner_result?,
            Err(err) => return Err(NetworkError::ShutdownFailed(err.to_string())),
        }

        self.toggle_off();

        Ok(())
    }

    pub async fn get_connected_peers(&self) -> Vec<M::PeerId> {
        self.network
            .connected_peers()
            .await
            .into_iter()
            .sorted()
            .collect::<Vec<_>>()
    }

    /// What this node may use toward `peer`: what both enabled and the peer
    /// last advertised. `LEGACY` for a peer that has not advertised, or whose
    /// latest Ack or Poll carried no advertisement. A layer above that sends a
    /// kind of payload only some peers can read asks this before each send.
    pub fn peer_capabilities(&self, peer: M::PeerId) -> PeerCapabilities {
        self.negotiation.shared(&peer)
    }

    /// Returns the ID of this node in the network
    pub fn local_id(&self) -> M::PeerId {
        self.network.local_id()
    }

    fn can_run(&self) -> bool {
        self.is_running.load(Ordering::Relaxed)
    }

    /// A task ending after `toggle_off` is the normal shutdown; before it, something died.
    fn log_task_ended(&self, task: &str) {
        if self.can_run() {
            log::error!(target: "ism", "{task} task prematurely ended");
        } else {
            log::info!(target: "ism", "{task} task ended: the message system was toggled off");
        }
    }

    fn toggle_off(&self) {
        self.is_running.store(false, Ordering::SeqCst);
    }

    async fn send_message_internal(
        &self,
        frame: OutboundFrame<M>,
    ) -> Result<(), NetworkError<OutboundFrame<M>>> {
        let res = self.network.send_message(frame).await;

        if res.is_err() {
            // Since I/O is corrupt, there is no chance of safe shutdown or recovery
            // at this time. We will just set the atomic bool to false and return the error
        }

        res
    }
}
