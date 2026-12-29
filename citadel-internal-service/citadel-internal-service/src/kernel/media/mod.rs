//! Media (audio/video) transport for a peer connection.
//!
//! Frames travel on the session's UDP channel, deliberately NOT on the reliable
//! peer channel that carries chat. Two reasons, and the second is the important
//! one:
//!
//!  * A call must not queue behind a file transfer or a burst of messages.
//!  * On a reliable ordered channel there is no such thing as a lost packet —
//!    congestion turns into unbounded latency instead, and a call that is three
//!    seconds behind is worse than one that dropped a frame. Media wants the
//!    lossy channel precisely because loss is the cheaper failure.
//!
//! This module owns framing and transport only. Encoding and decoding happen in
//! the browser via WebCodecs: it is the only path to hardware acceleration, and
//! the WASM build here has neither threads nor SIMD, so in-process codecs could
//! not reach realtime anyway. Payloads are opaque bytes to everything below.
//!
//! The UDP channel is delivered at most ONCE per peer connection, and dropping
//! its receive half tears the UDP path down at the protocol level (its Drop
//! sends DisconnectUDP). [`UdpState`] therefore treats the halves as a durable
//! resource of the peer connection: sessions borrow them and hand them back,
//! so the second and every later call on the same connection can still open.

mod binding;
mod budget;
#[cfg(test)]
mod delivers_tests;
mod fragments;
pub(crate) mod lane;
mod live_offer;
mod outbound;
pub(crate) mod pump;
#[cfg(test)]
mod pump_epoch_tests;
#[cfg(test)]
mod pump_restart_tests;
mod send_queue;
mod sender_restart;
mod sound_queue;
pub(crate) mod tagged_offer;
#[cfg(test)]
mod tests;
mod udp_state;

pub use binding::Binding;
pub use lane::{media_lane, MediaLaneRx, MediaLaneTx, MEDIA_LANE_CAPACITY};
pub use live_offer::{ended, live_halves, Halves};
pub use outbound::{FragmentSink, MediaOutbound, Outgoing};
pub use send_queue::Pushed;
pub use tagged_offer::{belongs, OfConnection, Offers};
pub use udp_state::{LateOffer, UdpState};

use citadel_internal_service_types::InternalServiceResponse;
use citadel_sdk::citadel_media::MediaConfig;
use citadel_sdk::logging::info;
use citadel_sdk::prelude::{PeerChannelRecvHalf, SecBuffer};
use futures::Stream;
use parking_lot::Mutex;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::mpsc::UnboundedSender;
use tokio::sync::oneshot;
use uuid::Uuid;

/// How long to wait for the UDP channel to arrive after a peer connects.
///
/// The channel is negotiated asynchronously after the handshake, so it is
/// normally already here; this only bounds the case where UDP never comes up,
/// so the caller gets a clear failure instead of a call that hangs on "connecting".
pub const UDP_WAIT: Duration = Duration::from_secs(5);

/// Wire tunables. Sized rather than guessed:
///
///  * 1000-byte fragments keep a datagram under a 1500-byte MTU once the wire
///    header and the AEAD overhead of the session's security level are added.
///  * 512 KiB frames comfortably fit a 1080p keyframe; anything larger is a bug
///    in the encoder configuration, and rejecting it before allocation is what
///    stops one bad frame exhausting memory.
///  * A 64-frame reorder window and 60 ms of jitter depth are the usual tradeoff
///    point: enough to absorb ordinary network reordering, short enough that the
///    added latency stays under the ~150 ms where conversation starts to feel
///    like a radio call.
pub(crate) const MEDIA_CONFIG: MediaConfig = MediaConfig {
    max_fragment_payload: 1000,
    max_frame_bytes: 512 * 1024,
    max_reorder_window: 64,
    jitter_depth_micros: 60_000,
    max_pending_frames: 256,
};

/// The wire epoch of the session a peer entry installs at `generation`: the low 16 bits of its
/// `media_generation`, the one counter that names a session (A5's binding generation too).
///
/// A receiver compares epochs only within one pump, and a pump lives for one channel, that is
/// one peer connection of the sender. Within it the sender's generation only grows (every open
/// and close bumps it), so a later session's epoch is newer, in serial arithmetic, for 2^15
/// sessions. A sender that restarts its agent comes back on a new connection, to a new pump.
pub(crate) const fn epoch_of(generation: u64) -> u16 {
    generation as u16
}

/// Largest encoded frame a client may submit; advertised in MediaSessionOpened.
pub const MAX_FRAME_BYTES: u32 = MEDIA_CONFIG.max_frame_bytes as u32;

/// The concrete session type stored on a live peer connection.
pub type PeerMediaSession<R> = MediaSession<PeerChannelRecvHalf<R>>;

/// A live media session with one peer.
///
/// Boxed where stored: peer entries exist whether or not there is ever a call.
pub struct MediaSession<S> {
    outbound: Arc<Mutex<MediaOutbound>>,
    /// The localhost client that opened the call. A MediaOpen from a different
    /// uuid means the browser reconnected; the old session can no longer
    /// deliver inbound frames and must be rebuilt, not confirmed.
    owner: Uuid,
    /// The connection the session's channel is of, and which session this is.
    binding: Binding,
    shutdown: Option<oneshot::Sender<()>>,
    pump: Option<tokio::task::JoinHandle<Option<S>>>,
    /// Where inbound frames go, kept so the pump can be restarted on a new transport.
    to_client: UnboundedSender<InternalServiceResponse>,
    media_lane: MediaLaneTx,
}

impl<S> MediaSession<S>
where
    S: Stream<Item = SecBuffer> + Unpin + Send + 'static,
{
    /// Start pumping inbound media. Synchronous by design: with the halves in
    /// hand there is nothing to wait for, so callers can run this under the
    /// connection map lock and rule out open/close races entirely.
    #[allow(clippy::too_many_arguments)]
    pub fn start(
        outbound: MediaOutbound,
        udp_rx: S,
        cid: u64,
        peer_cid: u64,
        owner: Uuid,
        binding: Binding,
        to_client: UnboundedSender<InternalServiceResponse>,
        media_lane: MediaLaneTx,
    ) -> Self {
        let (shutdown_tx, shutdown_rx) = oneshot::channel();
        let pump = crate::rt::spawn(pump::pump_inbound(
            udp_rx,
            shutdown_rx,
            cid,
            peer_cid,
            to_client.clone(),
            media_lane.clone(),
        ));
        info!(target: "citadel", "[Media] session open cid={cid} peer_cid={peer_cid} window={owner} binding={binding:?}");
        Self {
            outbound: Arc::new(Mutex::new(outbound)),
            owner,
            binding,
            shutdown: Some(shutdown_tx),
            pump: Some(pump),
            to_client,
            media_lane,
        }
    }

    /// The path the call rode ended and the SDK restored a UDP channel: the call moves to
    /// it. Outbound frames use `sink` from the next one on, and the inbound pump restarts
    /// on `udp_rx`. The old pump's receive half is dropped with it, which is right: the
    /// channel it belonged to ended with its route.
    pub fn rebind_transport(
        &mut self,
        sink: impl FragmentSink,
        udp_rx: S,
        cid: u64,
        peer_cid: u64,
    ) {
        if let Some(old) = self.pump.take() {
            old.abort();
        }
        self.shutdown = None;
        self.outbound.lock().replace_sink(sink);
        let (shutdown_tx, shutdown_rx) = oneshot::channel();
        self.pump = Some(crate::rt::spawn(pump::pump_inbound(
            udp_rx,
            shutdown_rx,
            cid,
            peer_cid,
            self.to_client.clone(),
            self.media_lane.clone(),
        )));
        self.shutdown = Some(shutdown_tx);
        info!(target: "citadel", "[Media] call moved to a restored UDP channel cid={cid} peer_cid={peer_cid}");
    }

    pub fn owner(&self) -> Uuid {
        self.owner
    }

    pub fn binding(&self) -> Binding {
        self.binding
    }

    /// False once the pump has exited — e.g. its client sender died on a
    /// WebSocket reconnect — meaning inbound delivery is permanently broken
    /// even though outbound still works.
    pub fn pump_alive(&self) -> bool {
        self.pump.as_ref().is_some_and(|pump| !pump.is_finished())
    }

    /// Whether both directions still run: the inbound pump and the outbound sender. A re-open
    /// confirms a session only when this holds.
    pub fn can_deliver(&self) -> bool {
        self.pump_alive() && self.outbound.lock().is_sending()
    }

    /// Shared handle for per-frame sends, so senders never touch the global map
    /// write lock at frame rate.
    pub fn outbound(&self) -> Arc<Mutex<MediaOutbound>> {
        self.outbound.clone()
    }

    /// Orderly teardown: stop the pump and recover the receive half so the next
    /// call on this peer connection can reuse it. `None` means the UDP stream
    /// itself ended and there is nothing left to lend.
    pub async fn close(mut self) -> Option<S> {
        if let Some(shutdown) = self.shutdown.take() {
            let _ = shutdown.send(());
        }
        let pump = self.pump.take()?;
        pump.await.ok().flatten()
    }
}

/// Last-resort cleanup when a session is dropped without `close()` — i.e. the
/// whole peer entry is going away. Aborting drops the receive half inside the
/// task, which correctly tears down the UDP path along with the connection.
impl<S> Drop for MediaSession<S> {
    fn drop(&mut self) {
        if let Some(pump) = self.pump.take() {
            pump.abort();
        }
    }
}
